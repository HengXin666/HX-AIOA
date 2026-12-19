import { CTX_BRIDGE_TIMEOUT_MS, CLOUD_PRODUCTS, MANUAL_PRODUCTS, CTX_ID_PREFIX, CTX_PRODUCTS, CTX_TOKEN_PREFIX, TOKEN_AGENT_KINDS, tokenKindOf, type CtxFilter, type CtxGrant, type CtxGrantCreate, type TokenAgentKind } from "@hx-aioa/protocol";
import { mintSecret, randomId, sha256, type Minted } from "../auth";
import { fnv } from "../agent-prompt";
import { CTX_PREFIX_SHOWN, CTX_USED_GAP_MS } from "./constants";

type BodyRow = { body: string };
export type CtxCause = { seq: number; hop: number };
// 桥接 (#672): 群里 @ 经网关以接入人身份转给它的一次; mid 是网关消息 id, 回调的 replyTo 按它对上
// watching (#681 方案 A): 网关回调只说明第一条回复写完, 首段发回后接着盯会话, 停了才 replied
// queued (#723): 坑满排着队, 还没转; 轮到时改成 forwarded
export type BridgeState = "forwarded" | "watching" | "replied" | "failed" | "queued";
// 范围令牌在某群的上游对话 (#723): 第一次在该群转发时新开, 之后该群都进它
export type BridgeSession = { accountId: string; projectId: string };
// 转发带的工作区与范围两段 (提示词 agent-mention-forward): 接入说明给过, 工作区随时 hxaioa workspaces 查, 同一上游对话只在第一次或变了时再带
// conv 是 "网关/对话 id" (还没有对话时为空, 算第一次); key 是这次两段的指纹, last 是这个对话上次记下的
type SaidKey = { ws: string; scope: string };
export type Said = { gid: string; conv: string; gateway: string; ws: string; scope: string; full: boolean; key: SaidKey; last?: SaidKey };
// done: 落定 (回复或失败) 的时间, 状态行的出错只留一会儿按它算 (#681); watching 时是最近一条新回复的时间
// turn: 落定它的那次回调的 mid (插话并成一回合的几行同一个), 盯梢只动自己这一回合的行
// live: 盯梢最近取到的上游动态 (#712), 进工作状态
export type Bridge = { gid: string; seq: number; room: string; gateway: string; mid: string; state: BridgeState; reason: string; at: number; done: number; turn?: string; live?: string };
export type GrantReq = CtxGrantCreate & { kind: TokenAgentKind; name: string; ttlMs: number };
const EXPIRES = "json_extract(body, '$.expires')";
const KIND = "json_extract(body, '$.kind')";
const PRODUCT = "json_extract(body, '$.product')";
const ALL_PRODUCTS = [...new Set<string>([...CTX_PRODUCTS, ...CLOUD_PRODUCTS])];
// #534 之前只有本机命令行颁发的令牌, 没种类也没产品的就是本地 Agent
const LEGACY_KIND: TokenAgentKind = "local";
// 桥接 (#672) 上线时刻 (取 2026-12-14 00:00 +08, 晚于部署), 之前颁发的网关 Hark 要迁
const BRIDGE_SINCE = 1797177600000;
// 跨群读记录留一周, 够回看执行记录
const READ_KEEP_MS = 7 * 86_400_000;

// 外接令牌只存 hash (同 registry.ts), 过滤器按账号存; 两张表只在颁发, 吊销, 改过滤器时写
export class CtxStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_grant_uid ON ctx_grant (uid)");
    this.fixKinds();
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_filter (uid TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, id))");
    // 每把令牌在每个群最近一次送达的触发 (#330), 回帖的接力深度从这里接上; 一次送达最多写一行
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_cause (gid TEXT NOT NULL, room TEXT NOT NULL, seq INTEGER NOT NULL, hop INTEGER NOT NULL, PRIMARY KEY (gid, room)) WITHOUT ROWID");
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_bridge (gid TEXT NOT NULL, seq INTEGER NOT NULL, room TEXT NOT NULL, gateway TEXT NOT NULL, mid TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gid, seq)) WITHOUT ROWID");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_mid ON ctx_bridge (gateway, mid)");
    if (!sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('ctx_bridge')").toArray().some((c) => c.name === "done")) sql.exec("ALTER TABLE ctx_bridge ADD COLUMN done INTEGER NOT NULL DEFAULT 0");
    if (!sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('ctx_bridge')").toArray().some((c) => c.name === "turn")) sql.exec("ALTER TABLE ctx_bridge ADD COLUMN turn TEXT NOT NULL DEFAULT ''");
    if (!sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('ctx_bridge')").toArray().some((c) => c.name === "live")) sql.exec("ALTER TABLE ctx_bridge ADD COLUMN live TEXT NOT NULL DEFAULT ''");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_room ON ctx_bridge (room, at)");
    // 跨群读 (#723): 为 task 群的任务读了 room 群 (或被拦, denied 是原因), 进那一回合的执行记录; 只记跨群的
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_read (gid TEXT NOT NULL, task TEXT NOT NULL, room TEXT NOT NULL, what TEXT NOT NULL, denied TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_read_task ON ctx_read (gid, task, at)");
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_session (gid TEXT NOT NULL, room TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY (gid, room)) WITHOUT ROWID");
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_said (gid TEXT NOT NULL, conv TEXT NOT NULL, ws TEXT NOT NULL, scope TEXT NOT NULL, PRIMARY KEY (gid, conv)) WITHOUT ROWID");
    this.bridgeOld();
  }

  /** 桥接上线 (#672) 前接入的网关 Hark 被固定成 "只有我能 @" (#635), 改成群里所有人; 每把只改一次 (bridged), 之后接入人再改的不动。 */
  private bridgeOld(): void {
    this.sql.exec(
      `UPDATE ctx_grant SET body = json_set(body, '$.mention', json('{"mode":"all"}'), '$.bridged', 1) WHERE json_extract(body, '$.target.gateway') IS NOT NULL AND json_extract(body, '$.bridged') IS NULL AND json_extract(body, '$.created') < ? AND ${PRODUCT} IN (SELECT value FROM json_each(?))`,
      BRIDGE_SINCE,
      JSON.stringify(MANUAL_PRODUCTS),
    );
  }

  bridge(b: Bridge): void {
    this.sql.exec("INSERT OR REPLACE INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", b.gid, b.seq, b.room, b.gateway, b.mid, b.state, b.reason, b.at, b.done);
  }

  session(gid: string, room: string): BridgeSession | null {
    return this.sql.exec<BridgeSession>("SELECT account AS accountId, project AS projectId FROM ctx_session WHERE gid = ? AND room = ?", gid, room).toArray()[0] ?? null;
  }

  saveSession(gid: string, room: string, s: BridgeSession): void {
    this.sql.exec("INSERT OR REPLACE INTO ctx_session (gid, room, account, project) VALUES (?, ?, ?, ?)", gid, room, s.accountId, s.projectId);
  }

  /** 这次转发带哪两段: 对话还没有 (要新开) 或指纹变了才带, 新建了绑定 (带登录) 总带; 范围一段连群 id 算 (同一对话收几个群时换群再带)。 */
  toSay(gid: string, gateway: string, projectId: string | undefined, ws: { text: string; key: string; fresh: boolean }, scope: string, room: string): Said {
    const conv = projectId ? `${gateway}/${projectId}` : "";
    const key = { ws: fnv(ws.key), scope: fnv(`${scope}\n${room}`) };
    const last = conv ? this.sql.exec<SaidKey>("SELECT ws, scope FROM ctx_said WHERE gid = ? AND conv = ?", gid, conv).toArray()[0] : undefined;
    const withWs = ws.fresh || last?.ws !== key.ws;
    const withScope = last?.scope !== key.scope;
    return { gid, conv, gateway, key, ...(last ? { last: { ws: last.ws, scope: last.scope } } : {}), ws: withWs ? ws.text : "", scope: withScope ? scope : "", full: withWs && withScope };
  }

  /** 发成功后: 范围令牌该群的对话换了就记 (session); 记下落到的对话这次的两段指纹, 落进了别的对话而有一段没带就不记 (下次再带), 没变不写。 */
  landed(said: Said, projectId: string | undefined, session?: { room: string; accountId: string; was?: string }): void {
    if (session && projectId && projectId !== session.was) this.saveSession(said.gid, session.room, { accountId: session.accountId, projectId });
    const conv = projectId ? `${said.gateway}/${projectId}` : "";
    if (!conv || (conv !== said.conv && !said.full)) return;
    if (conv === said.conv && said.last?.ws === said.key.ws && said.last.scope === said.key.scope) return;
    this.sql.exec("INSERT OR REPLACE INTO ctx_said (gid, conv, ws, scope) VALUES (?, ?, ?, ?)", said.gid, conv, said.key.ws, said.key.scope);
  }

  /** 占着坑位的群 (#723): 有等回调且没过时限的转发。 */
  busyRooms(gid: string, now = Date.now()): string[] {
    return this.sql.exec<{ room: string }>("SELECT DISTINCT room FROM ctx_bridge WHERE gid = ? AND state = 'forwarded' AND max(at, done) > ?", gid, now - CTX_BRIDGE_TIMEOUT_MS).toArray().map((r) => r.room);
  }

  /** 它此刻在跑的群 (#723, 跨群读的任务群): 等回调或盯梢中的桥接转发, 加上 timeout 内送达过触发的群 (读写模式)。 */
  activeRooms(gid: string, now: number, recent: (seq: number) => number): string[] {
    const since = now - CTX_BRIDGE_TIMEOUT_MS;
    const bridged = this.sql.exec<{ room: string }>("SELECT DISTINCT room FROM ctx_bridge WHERE gid = ? AND ((state = 'forwarded' AND max(at, done) > ?) OR (state = 'watching' AND done > ?))", gid, since, since).toArray().map((r) => r.room);
    const caused = this.sql.exec<{ room: string; seq: number }>("SELECT room, seq FROM ctx_cause WHERE gid = ?", gid).toArray().filter((c) => recent(c.seq) > since).map((c) => c.room);
    return [...new Set([...bridged, ...caused])];
  }

  noteRead(gid: string, task: string, room: string, what: string, denied: string, now = Date.now()): void {
    this.sql.exec("INSERT INTO ctx_read (gid, task, room, what, denied, at) VALUES (?, ?, ?, ?, ?, ?)", gid, task, room, what, denied, now);
  }

  reads(gid: string, task: string, from: number, to: number): { room: string; what: string; denied: string; at: number }[] {
    return this.sql.exec<{ room: string; what: string; denied: string; at: number }>("SELECT room, what, denied, at FROM ctx_read WHERE gid = ? AND task = ? AND at >= ? AND at <= ? ORDER BY at LIMIT 50", gid, task, from, to).toArray();
  }

  /** 排着队的转发, 先来先到。 */
  queued(gid: string): Bridge[] {
    return this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND state = 'queued' ORDER BY at, seq", gid).toArray();
  }

  /** 有排队的令牌: 坑位空出来时逐把放。 */
  queuedGrants(): string[] {
    return this.sql.exec<{ gid: string }>("SELECT DISTINCT gid FROM ctx_bridge WHERE state = 'queued'").toArray().map((r) => r.gid);
  }

  /** 本群在 seq 之前最近的一次转发 (#827): 新 @ 并不并进上一回合看它。 */
  bridgeBefore(gid: string, room: string, seq: number): Bridge | null {
    return this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND room = ? AND seq < ? ORDER BY seq DESC LIMIT 1", gid, room, seq).toArray()[0] ?? null;
  }

  bridgeOf(gid: string, seq: number): Bridge | null {
    return this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND seq = ?", gid, seq).toArray()[0] ?? null;
  }

  /** 本群第 seq 条 @ 的那次转发 (#712 执行记录): 一条 @ 只转给一个桥接 Agent 时一行, 多个时取最早的。 */
  bridgeAt(room: string, seq: number): Bridge | null {
    return this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE room = ? AND seq = ? ORDER BY at LIMIT 1", room, seq).toArray()[0] ?? null;
  }

  /** 记下这一次转发的上游动态 (#712)。 */
  bridgeDoing(b: Bridge, live: string): void {
    this.sql.exec("UPDATE ctx_bridge SET live = ? WHERE gid = ? AND seq = ?", live, b.gid, b.seq);
  }

  bridgeByMid(gateway: string, mid: string): Bridge | null {
    return mid ? (this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gateway = ? AND mid = ?", gateway, mid).toArray()[0] ?? null) : null;
  }

  /** 这次回复要一起回的最早那次转发 (同一令牌同一网关同一群, 还没回, 不晚于 b); 网关把插话并成一回合时从它起收回复 (#674); 别的群是别的对话 (#723)。 */
  bridgeFirst(b: Bridge): Bridge {
    return this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND gateway = ? AND room = ? AND state = 'forwarded' AND at <= ? AND mid != '' ORDER BY at, seq LIMIT 1", b.gid, b.gateway, b.room, b.at).toArray()[0] ?? b;
  }

  /** 回复落定: 这一次与同一令牌在同一群在它之前还没回的转发一起标 (网关会把插话并成一条回复)。 */
  bridgeDone(b: Bridge, state: BridgeState, reason: string, now = Date.now()): void {
    this.sql.exec("UPDATE ctx_bridge SET state = ?, reason = ?, done = ?, turn = ? WHERE gid = ? AND gateway = ? AND room = ? AND state = 'forwarded' AND at <= ?", state, reason, now, b.mid, b.gid, b.gateway, b.room, b.at);
  }

  /** 网关说会话还在跑 (#790): 这一回合 (等回调的这行, 或已判出错的几行) 回到等回调, 截止从 now 再算 (协议 ctxBridgeTurnOpen 看 done)。 */
  bridgeAlive(b: Bridge, now = Date.now()): void {
    this.sql.exec("UPDATE ctx_bridge SET state = 'forwarded', reason = '', done = ? WHERE gid = ? AND gateway = ? AND ((state = 'forwarded' AND mid = ?) OR (state = 'failed' AND turn = ?))", now, b.gid, b.gateway, b.mid, b.turn || b.mid);
  }

  /** 盯梢 (#681) 发回一段新回复: 这一回合 (b 那次回调落定的几行) 的最近动静记到 done; 更早还在盯的别的回合不动。 */
  bridgeSeen(b: Bridge, now = Date.now()): void {
    this.sql.exec("UPDATE ctx_bridge SET done = ? WHERE gid = ? AND gateway = ? AND state = 'watching' AND turn = ?", now, b.gid, b.gateway, b.turn || b.mid);
  }

  /** 盯梢停了: 这一回合落定为 replied。 */
  bridgeEnd(b: Bridge, now = Date.now()): void {
    this.sql.exec("UPDATE ctx_bridge SET state = 'replied', done = ? WHERE gid = ? AND gateway = ? AND state = 'watching' AND turn = ?", now, b.gid, b.gateway, b.turn || b.mid);
  }

  /** 本群转发晚于 at 或落定晚于 done 的, 加上最近 at 之后还有动静的盯梢 (#681 工作状态只看最近的)。 */
  bridgeRoom(room: string, at: number, done: number): Bridge[] {
    return this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE room = ? AND (at > ? OR done > ? OR (state IN ('watching', 'forwarded') AND done > ?) OR state = 'queued') ORDER BY at", room, at, done, at).toArray();
  }

  /** 有最近转发或落定的群: DO 重启后按它重建工作状态。 */
  bridgeRooms(at: number, done: number): string[] {
    return this.sql.exec<{ room: string }>("SELECT DISTINCT room FROM ctx_bridge WHERE at > ? OR done > ? OR (state IN ('watching', 'forwarded') AND done > ?) OR state = 'queued'", at, done, at).toArray().map((r) => r.room);
  }

  /** 记下送达的触发; 重连补发的旧触发不回写。 */
  noteCause(gid: string, room: string, c: CtxCause): void {
    this.sql.exec(
      "INSERT INTO ctx_cause (gid, room, seq, hop) VALUES (?, ?, ?, ?) ON CONFLICT (gid, room) DO UPDATE SET seq = excluded.seq, hop = excluded.hop WHERE excluded.seq > ctx_cause.seq",
      gid,
      room,
      c.seq,
      c.hop,
    );
  }

  /** 种类按数据重算 (#586), 同 tokenKindOf: 只在一张清单里的产品定种类 (如 #534 时补成本地的 Hark 改成用户触发), 否则留存的种类; 既没种类也没产品的是 #534 前本机命令行颁发的; 一条 UPDATE 只写变了的行。 */
  private fixKinds(): void {
    const arms = TOKEN_AGENT_KINDS.map((k) => [JSON.stringify(ALL_PRODUCTS.filter((p) => tokenKindOf(undefined, p) === k)), k]);
    const want = `CASE ${arms.map(() => `WHEN ${PRODUCT} IN (SELECT value FROM json_each(?)) THEN ?`).join(" ")} WHEN ${KIND} IN (SELECT value FROM json_each(?)) THEN ${KIND} ELSE ? END`;
    const args = [...arms.flat(), JSON.stringify(TOKEN_AGENT_KINDS), LEGACY_KIND];
    this.sql.exec(`UPDATE ctx_grant SET body = json_set(body, '$.kind', ${want}) WHERE ${KIND} IS NOT ${want}`, ...args, ...args);
  }

  causeOf(gid: string, room: string): CtxCause | null {
    return this.sql.exec<CtxCause>("SELECT seq, hop FROM ctx_cause WHERE gid = ? AND room = ?", gid, room).toArray()[0] ?? null;
  }

  async issue(uid: string, req: GrantReq, now = Date.now()): Promise<{ grant: CtxGrant; token: string }> {
    return this.add(uid, req, await mintSecret(CTX_TOKEN_PREFIX), now);
  }

  add(uid: string, req: GrantReq, { secret: token, hash }: Minted, now = Date.now()): { grant: CtxGrant; token: string } {
    const grant: CtxGrant = {
      id: randomId(CTX_ID_PREFIX),
      name: req.name,
      uid,
      kind: req.kind,
      scope: req.scope,
      perms: [...req.perms],
      triggers: req.triggers?.length ? [...req.triggers] : ["mention"],
      prefix: token.slice(0, CTX_PREFIX_SHOWN),
      created: now,
      expires: now + req.ttlMs,
    };
    if (req.product) grant.product = req.product;
    if (req.target) grant.target = req.target;
    if (req.filter) grant.filter = req.filter;
    if (req.mention) grant.mention = req.mention;
    if (req.task) grant.task = req.task;
    if (req.workspace) grant.workspace = true;
    this.sql.exec("INSERT INTO ctx_grant (id, hash, uid, body) VALUES (?, ?, ?, ?)", grant.id, hash, uid, JSON.stringify(grant));
    return { grant, token };
  }

  /** 明文令牌换成授权; 过期当不存在, 最近使用最多 10 分钟写一次。 */
  async bySecret(token: string, client: string | null, now = Date.now()): Promise<CtxGrant | null> {
    if (!token.startsWith(CTX_TOKEN_PREFIX)) return null;
    const row = this.sql.exec<BodyRow>("SELECT body FROM ctx_grant WHERE hash = ?", await sha256(token)).toArray()[0];
    if (!row) return null;
    const g = JSON.parse(row.body) as CtxGrant;
    if (g.expires <= now) return null;
    if (!g.used || now - g.used > CTX_USED_GAP_MS) {
      g.used = now;
      if (client) g.client = client;
      this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id);
    }
    return g;
  }

  grant(id: string): CtxGrant | null {
    const row = this.sql.exec<BodyRow>("SELECT body FROM ctx_grant WHERE id = ?", id).toArray()[0];
    return row ? (JSON.parse(row.body) as CtxGrant) : null;
  }

  grants(uid: string): CtxGrant[] {
    return this.sql.exec<BodyRow>("SELECT body FROM ctx_grant WHERE uid = ? ORDER BY id", uid).toArray().map((r) => JSON.parse(r.body) as CtxGrant);
  }

  /** 没过期的; 过期的由每天的清理删掉。 */
  live(now = Date.now()): CtxGrant[] {
    return this.sql.exec<BodyRow>(`SELECT body FROM ctx_grant WHERE ${EXPIRES} > ? ORDER BY id`, now).toArray().map((r) => JSON.parse(r.body) as CtxGrant);
  }

  /** 已过期的; 每天的清理逐把走吊销切点。 */
  expired(now = Date.now()): CtxGrant[] {
    return this.sql.exec<BodyRow>(`SELECT body FROM ctx_grant WHERE ${EXPIRES} <= ? ORDER BY id`, now).toArray().map((r) => JSON.parse(r.body) as CtxGrant);
  }

  /** 每天的清理 cron: 删掉过期的令牌与已不在的令牌的触发记录, 返回删了几把令牌。 */
  prune(now = Date.now()): number {
    const n = this.sql.exec(`DELETE FROM ctx_grant WHERE ${EXPIRES} <= ?`, now).rowsWritten;
    this.sql.exec("DELETE FROM ctx_cause WHERE gid NOT IN (SELECT id FROM ctx_grant)");
    this.sql.exec("DELETE FROM ctx_bridge WHERE gid NOT IN (SELECT id FROM ctx_grant)");
    this.sql.exec("DELETE FROM ctx_session WHERE gid NOT IN (SELECT id FROM ctx_grant)");
    this.sql.exec("DELETE FROM ctx_said WHERE gid NOT IN (SELECT id FROM ctx_grant)");
    this.sql.exec("DELETE FROM ctx_read WHERE gid NOT IN (SELECT id FROM ctx_grant) OR at < ?", now - READ_KEEP_MS);
    return n;
  }

  /** 重置 (#811): 换令牌 hash 与授权体, 清掉每群对话与已带段记录, 下一句 @ 在各群重新开。 */
  rekey(g: CtxGrant, hash: string): void {
    this.sql.exec("UPDATE ctx_grant SET hash = ?, body = ? WHERE id = ?", hash, JSON.stringify(g), g.id);
    this.sql.exec("DELETE FROM ctx_session WHERE gid = ?", g.id);
    this.sql.exec("DELETE FROM ctx_said WHERE gid = ?", g.id);
  }

  update(g: CtxGrant): void {
    this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id);
  }

  /** 第一次用上: 记下时间, 只有第一次返回 true (重复调用不再写)。 */
  join(g: CtxGrant, now = Date.now()): boolean {
    if (g.joined) return false;
    g.joined = now;
    this.update(g);
    return true;
  }

  /** 接入链接第一次被读取 (#653): 记下时间, 只有第一次写; 返回记下的时间。 */
  open(g: CtxGrant, now = Date.now()): number {
    if (g.opened) return g.opened;
    g.opened = now;
    this.update(g);
    return now;
  }

  revoke(uid: string, id: string): boolean {
    const gone = this.sql.exec("DELETE FROM ctx_grant WHERE id = ? AND uid = ?", id, uid).rowsWritten > 0;
    if (gone) this.sql.exec("DELETE FROM ctx_cause WHERE gid = ?", id);
    return gone;
  }

  filter(uid: string, id: string): CtxFilter | null {
    const row = this.sql.exec<BodyRow>("SELECT body FROM ctx_filter WHERE uid = ? AND id = ?", uid, id).toArray()[0];
    return row ? (JSON.parse(row.body) as CtxFilter) : null;
  }

  filters(uid: string): CtxFilter[] {
    return this.sql.exec<BodyRow>("SELECT body FROM ctx_filter WHERE uid = ? ORDER BY id", uid).toArray().map((r) => JSON.parse(r.body) as CtxFilter);
  }

  saveFilter(uid: string, f: CtxFilter): void {
    this.sql.exec("INSERT INTO ctx_filter (uid, id, body) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET body = excluded.body", uid, f.id, JSON.stringify(f));
  }

  deleteFilter(uid: string, id: string): boolean {
    return this.sql.exec("DELETE FROM ctx_filter WHERE uid = ? AND id = ?", uid, id).rowsWritten > 0;
  }
}
