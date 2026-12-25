import { CTX_BRIDGE_TIMEOUT_MS, CLOUD_PRODUCTS, manualProducts, CTX_ID_PREFIX, CTX_PRODUCTS, CTX_TOKEN_PREFIX, TOKEN_AGENT_KINDS, tokenKindOf, withRootPerms, type CtxFilter, type CtxGrant, type CtxGrantCreate, type TokenAgentKind } from "@hx-aioa/protocol";
import { mintSecret, randomId, sha256, type Minted } from "../auth";
import { BridgeLast } from "./bridge-last";
import { BridgeMem } from "./bridge-mem";
import { BridgeOpen } from "./bridge-open";
import { CTX_PREFIX_SHOWN, CTX_USED_GAP_MS, CTX_USED_PERSIST_MS } from "./constants";
import { ensureColumns, stable } from "../schema";

type BodyRow = { body: string };
// 令牌常驻内存 (#1043): 按 id 存冻结的授权, hash 换 id; sorted 是按 id 排好的列表, 写时作废
// fresh: 本次唤醒里 used 已对过库的令牌 (快照里的 used 可能旧); snapAt: 快照上次写的时刻; usedDirty: 内存的 used 还没进快照; rowUsed: 令牌行里存的 used (#1400)
type Grants = { byId: Map<string, CtxGrant>; byHash: Map<string, string>; sorted: CtxGrant[] | null; fresh: Set<string>; snapAt: number; usedDirty: boolean; rowUsed: Map<string, number> };
// 令牌快照 (#1043 片6): 整张令牌表 (含 hash) 存成一行, 唤醒后读 1 行而不是 G 行; 颁发, 改, 吊销, 清理时重写, 只改 used 时最多每小时并进一次
type Snap = { at: number; rows: [string, CtxGrant][] };
const SNAP_KEY = "grants";
const SNAP_USED_MS = 3_600_000;
// 一行太大 (DO 单行上限 2 MB) 就不存快照, 退回每次唤醒整表读
const SNAP_MAX_BYTES = 1_500_000;
export type CtxCause = { seq: number; hop: number };
// 桥接 (#672): 群里 @ 经网关以接入人身份转给它的一次; mid 是网关消息 id, 回调的 replyTo 按它对上
// watching (#681 方案 A): 网关回调只说明第一条回复写完, 首段发回后接着盯会话, 停了才 replied
// queued (#723): 坑满排着队, 还没转; 轮到时改成 forwarded
export type BridgeState = "forwarded" | "watching" | "replied" | "failed" | "queued";
// 范围令牌在某群的上游对话 (#723): 第一次在该群转发时新开, 之后该群都进它
export type BridgeSession = { accountId: string; projectId: string };
// done: 落定 (回复或失败) 的时间, 状态行的出错只留一会儿按它算 (#681); watching 时是最近一条新回复的时间
// turn: 落定它的那次回调的 mid (插话并成一回合的几行同一个), 盯梢只动自己这一回合的行
// live: 盯梢最近取到的上游动态 (#712), 进工作状态
export type Bridge = { gid: string; seq: number; room: string; gateway: string; mid: string; state: BridgeState; reason: string; at: number; done: number; turn?: string; live?: string };
export type GrantReq = CtxGrantCreate & { kind: TokenAgentKind; name: string; ttlMs: number };
const KIND = "json_extract(body, '$.kind')";
const PRODUCT = "json_extract(body, '$.product')";
const ALL_PRODUCTS = [...new Set<string>([...CTX_PRODUCTS, ...CLOUD_PRODUCTS])];
// #534 之前只有本机命令行颁发的令牌, 没种类也没产品的就是本地 Agent
const LEGACY_KIND: TokenAgentKind = "local";
// 桥接 (#672) 上线时刻 (取 2026-12-14 00:00 +08, 晚于部署), 之前颁发的网关 Hark 要迁
const BRIDGE_SINCE = 1797177600000;
// 跨群读记录留一周, 够回看执行记录
const READ_KEEP_MS = 7 * 86_400_000;
// 转发记录留一周 (#1043): 落定 (或早已超时) 一周的行在每天的清理里删, 按令牌按群的扫描不随历史变大; 排队的不删
export const BRIDGE_KEEP_MS = 7 * 86_400_000;
// 还开着的转发 (等回调, 盯梢, 排队) 与落定的转发各一个部分索引 (#1043): 工作状态只读开着的与刚落定的, 不扫全群历史; 查询里写同一条件并用 INDEXED BY 钉住 (没有统计信息时规划器会挑按群的索引)
const OPEN = "state IN ('forwarded', 'watching', 'queued')";
const SETTLED = "state IN ('replied', 'failed')";
const GOPEN = "ctx_bridge INDEXED BY ctx_bridge_gopen";
// 一次性迁移的标记 (#1043): 种类按清单算, 清单变了标记跟着变, 重跑一次
const MARK_BRIDGED = "bridge-old-672";
const MARK_KINDS = "fix-kinds-586";
const MARK_ORPHANS = "orphans-1043";

const freeze = <T>(v: T): T => {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    for (const x of Object.values(v)) freeze(x);
    Object.freeze(v);
  }
  return v;
};

// 外接令牌只存 hash (同 registry.ts), 过滤器按账号存; 两张表只在颁发, 吊销, 改过滤器时写
export class CtxStore {
  private mem: Grants | null = null;
  private lb?: BridgeLast;
  private readonly bm = new BridgeMem(); // 转发行的 live 与盯梢 done 只在内存 (#1350)
  private readonly bo: BridgeOpen; // 开着的与刚落定的转发行常驻内存 (#21337), 写完交进来

  constructor(readonly sql: SqlStorage) {
    this.bo = new BridgeOpen(sql);
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_grant_uid ON ctx_grant (uid)");
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_mark (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_snap (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
    const marks = new Map(stable<{ k: string; v: string }>(sql, "ctx_mark", "SELECT k, v FROM ctx_mark").map((r) => [r.k, r.v]));
    if (this.fixKinds(marks)) this.unsnap();
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_filter (uid TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, id))");
    // 每把令牌在每个群最近一次送达的触发 (#330), 回帖的接力深度从这里接上; 一次送达最多写一行
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_cause (gid TEXT NOT NULL, room TEXT NOT NULL, seq INTEGER NOT NULL, hop INTEGER NOT NULL, PRIMARY KEY (gid, room)) WITHOUT ROWID");
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_bridge (gid TEXT NOT NULL, seq INTEGER NOT NULL, room TEXT NOT NULL, gateway TEXT NOT NULL, mid TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gid, seq)) WITHOUT ROWID");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_mid ON ctx_bridge (gateway, mid)");
    ensureColumns(sql, "ctx_bridge", [["done", "INTEGER NOT NULL DEFAULT 0"], ["turn", "TEXT NOT NULL DEFAULT ''"], ["live", "TEXT NOT NULL DEFAULT ''"]]);
    // 回合卡的执行记录按 (群, 消息 seq) 找这次转发 (#1043): 原来 (room, at) 索引要读这个群一周的转发, 换成 (room, seq) 读一行, 写入代价不变
    sql.exec("DROP INDEX IF EXISTS ctx_bridge_room");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_rseq ON ctx_bridge (room, seq)");
    // 吊销了等每天清理的令牌 (#1043), 清理按它删, 不再 NOT IN 整表扫
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_gone (gid TEXT PRIMARY KEY) WITHOUT ROWID");
    // 按群开着的部分索引 (#21337): 读它的都改读内存 (bridge-open.ts), 删掉后每次转发, 改状态, 落定各少写一个索引行
    sql.exec("DROP INDEX IF EXISTS ctx_bridge_open");
    sql.exec(`CREATE INDEX IF NOT EXISTS ctx_bridge_settled ON ctx_bridge (done) WHERE ${SETTLED}`);
    // 按令牌的开着的转发 (#1043 片6): 判坑位, 排队, 回调落定, 盯梢只碰这把令牌开着的几行, 不扫它一周的历史
    sql.exec(`CREATE INDEX IF NOT EXISTS ctx_bridge_gopen ON ctx_bridge (gid) WHERE ${OPEN}`);
    // 跨群读 (#723): 为 task 群的任务读了 room 群 (或被拦, denied 是原因), 进那一回合的执行记录; 只记跨群的
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_read (gid TEXT NOT NULL, task TEXT NOT NULL, room TEXT NOT NULL, what TEXT NOT NULL, denied TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_read_task ON ctx_read (gid, task, at)");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_read_at ON ctx_read (at)");
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_session (gid TEXT NOT NULL, room TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY (gid, room)) WITHOUT ROWID");
    // #816 的已带段指纹表, #854 改成只在新开对话时带后不再用
    sql.exec("DROP TABLE IF EXISTS ctx_said");
    if (this.bridgeOld(marks)) this.unsnap();
  }

  private mark(k: string, v: string): void {
    this.sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, v);
  }

  /** 桥接上线 (#672) 前接入的网关 Hark 被固定成 "只有我能 @" (#635), 改成群里所有人; 每把只改一次 (bridged), 之后接入人再改的不动; 整表只扫一次。 */
  private bridgeOld(marks: Map<string, string>): boolean {
    if (marks.has(MARK_BRIDGED)) return false;
    this.sql.exec(
      `UPDATE ctx_grant SET body = json_set(body, '$.mention', json('{"mode":"all"}'), '$.bridged', 1) WHERE json_extract(body, '$.target.gateway') IS NOT NULL AND json_extract(body, '$.bridged') IS NULL AND json_extract(body, '$.created') < ? AND ${PRODUCT} IN (SELECT value FROM json_each(?))`,
      BRIDGE_SINCE,
      JSON.stringify(manualProducts()),
    );
    this.mark(MARK_BRIDGED, "1");
    return true;
  }

  bridge(b: Bridge): void {
    this.lb?.stale(b.gid), this.bm.reset(b);
    this.wrote(this.sql.exec<Bridge>(
      "INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (gid, seq) DO UPDATE SET room = excluded.room, gateway = excluded.gateway, mid = excluded.mid, state = excluded.state, reason = excluded.reason, at = excluded.at, done = excluded.done, turn = '', live = '' RETURNING *",
      b.gid, b.seq, b.room, b.gateway, b.mid, b.state, b.reason, b.at, b.done,
    ));
  }

  // 写过转发行, 落库后的整行交给内存表; opens 读内存里开着的 (#21337), 按 at, seq 排, 盖上瞬时字段
  private wrote(cur: SqlStorageCursor<Bridge>): void {
    const rows = cur.toArray();
    this.bo.put(rows);
    if (this.onTasks) for (const gid of new Set(rows.map((r) => r.gid))) this.onTasks(gid);
  }
  private opens(gid?: string): Bridge[] { return this.bm.all(this.bo.opens().filter((r) => gid === undefined || r.gid === gid)); }

  session(gid: string, room: string): BridgeSession | null {
    return this.sql.exec<BridgeSession>("SELECT account AS accountId, project AS projectId FROM ctx_session WHERE gid = ? AND room = ?", gid, room).toArray()[0] ?? null;
  }

  saveSession(gid: string, room: string, s: BridgeSession): void {
    this.sql.exec("INSERT INTO ctx_session (gid, room, account, project) VALUES (?, ?, ?, ?) ON CONFLICT (gid, room) DO UPDATE SET account = excluded.account, project = excluded.project", gid, room, s.accountId, s.projectId);
  }

  /** 新开的上游对话记下, 之后进它 (#854 初始化只一次): 范围令牌记本群的 (room); 其余 (改了目标还没对话的) 记进接入目标, 期间目标被改过就不动。 */
  opened(g: CtxGrant, room: string | null, at: BridgeSession): void {
    if (room) return this.saveSession(g.id, room, at);
    const cur = this.grant(g.id);
    const t = cur?.target;
    if (cur && t && !t.projectId && t.gateway === g.target?.gateway && t.agentId === g.target.agentId && t.accountId === at.accountId) this.update({ ...cur, target: { ...t, projectId: at.projectId } });
  }

  /** 占着坑位的群 (#723): 有等回调且没过时限的转发。 */
  busyRooms(gid: string, now = Date.now()): string[] {
    return [...new Set(this.bo.opens(now).filter((r) => r.gid === gid && r.state === "forwarded" && Math.max(r.at, r.done) > now - CTX_BRIDGE_TIMEOUT_MS).map((r) => r.room))];
  }

  /** 它此刻在跑的群 (#723, 跨群读的任务群): 等回调或盯梢中的桥接转发, 加上 timeout 内送达过触发的群 (读写模式)。 */
  activeRooms(gid: string, now: number, recent: (seq: number) => number): string[] {
    const since = now - CTX_BRIDGE_TIMEOUT_MS;
    const bridged = this.bo.opens(now).filter((r) => r.gid === gid && ((r.state === "forwarded" && Math.max(r.at, r.done) > since) || (r.state === "watching" && r.done > since))).map((r) => r.room);
    const caused = this.sql.exec<{ room: string; seq: number }>("SELECT room, seq FROM ctx_cause WHERE gid = ?", gid).toArray().filter((c) => recent(c.seq) > since).map((c) => c.room);
    return [...new Set([...bridged, ...caused])];
  }

  /** activeRooms 里最早一个到期的时刻 (#1529 读副本按它让有任务群的搜索过期); 没有任务群给 0。 */
  activeUntil(gid: string, now: number, recent: (seq: number) => number): number {
    const since = now - CTX_BRIDGE_TIMEOUT_MS;
    const ends = [
      ...this.bo.opens(now).filter((r) => r.gid === gid && ((r.state === "forwarded" && Math.max(r.at, r.done) > since) || (r.state === "watching" && r.done > since))).map((r) => (r.state === "forwarded" ? Math.max(r.at, r.done) : r.done)),
      ...this.sql.exec<{ seq: number }>("SELECT seq FROM ctx_cause WHERE gid = ?", gid).toArray().map((c) => recent(c.seq)).filter((t) => t > since),
    ];
    return ends.length ? Math.min(...ends) + CTX_BRIDGE_TIMEOUT_MS : 0;
  }

  /** 任务群可能变了 (转发行写入, 触发落库): CtxService 接到读副本作废 (#1529)。 */
  onTasks?: (gid: string) => void;

  noteRead(gid: string, task: string, room: string, what: string, denied: string, now = Date.now()): void {
    this.sql.exec("INSERT INTO ctx_read (gid, task, room, what, denied, at) VALUES (?, ?, ?, ?, ?, ?)", gid, task, room, what, denied, now);
  }

  reads(gid: string, task: string, from: number, to: number): { room: string; what: string; denied: string; at: number }[] {
    return this.sql.exec<{ room: string; what: string; denied: string; at: number }>("SELECT room, what, denied, at FROM ctx_read WHERE gid = ? AND task = ? AND at >= ? AND at <= ? ORDER BY at LIMIT 50", gid, task, from, to).toArray();
  }

  /** 排着队的转发, 先来先到。 */
  queued(gid: string): Bridge[] {
    return this.opens(gid).filter((r) => r.state === "queued");
  }

  /** 有排队的令牌: 坑位空出来时逐把放。 */
  queuedGrants(): string[] {
    return [...new Set(this.bo.opens().filter((r) => r.state === "queued").map((r) => r.gid))];
  }

  /** 本群在 seq 之前最近的一次转发 (#827): 新 @ 并不并进上一回合看它。 */
  bridgeBefore(gid: string, room: string, seq: number): Bridge | null {
    return this.bm.over(this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND room = ? AND seq < ? ORDER BY seq DESC LIMIT 1", gid, room, seq).toArray()[0] ?? null);
  }

  /** 这些令牌各自最近一回合 (#998 片5, #1199): 记住过的不再读表 (#1303, 见 bridge-last.ts)。 */
  bridgeLatestMany(gids: readonly string[]): Map<string, Bridge> { return new Map([...(this.lb ??= new BridgeLast(this.sql)).many(gids)].map(([g, b]) => [g, this.bm.over(b)])); }

  bridgeOf(gid: string, seq: number): Bridge | null {
    return this.bm.over(this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND seq = ?", gid, seq).toArray()[0] ?? null);
  }

  /** 本群第 seq 条 @ 的那次转发 (#712 执行记录): 一条 @ 只转给一个桥接 Agent 时一行, 多个时取最早的。 */
  bridgeAt(room: string, seq: number): Bridge | null {
    return this.bm.over(this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE room = ? AND seq = ? ORDER BY at LIMIT 1", room, seq).toArray()[0] ?? null);
  }

  /** 记下这一次转发的上游动态 (#712): 只在内存 (#1350), 读转发行时盖上。 */
  bridgeDoing(b: Bridge, live: string): void { this.lb?.stale(b.gid), this.bm.doing(b, live); }

  bridgeByMid(gateway: string, mid: string): Bridge | null {
    return mid ? this.bm.over(this.bo.byMid(gateway, mid) ?? this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gateway = ? AND mid = ?", gateway, mid).toArray()[0] ?? null) : null;
  }

  /** 这次回复要一起回的最早那次转发 (同一令牌同一网关同一群, 还没回, 不晚于 b); 网关把插话并成一回合时从它起收回复 (#674); 别的群是别的对话 (#723)。 */
  bridgeFirst(b: Bridge): Bridge {
    return this.opens(b.gid).find((r) => r.gateway === b.gateway && r.room === b.room && r.state === "forwarded" && r.at <= b.at && r.mid !== "") ?? b;
  }

  /** 回复落定: 这一次与同一令牌在同一群在它之前还没回的转发一起标 (网关会把插话并成一条回复)。 */
  bridgeDone(b: Bridge, state: BridgeState, reason: string, now = Date.now()): void {
    this.lb?.stale(b.gid);
    this.wrote(this.sql.exec<Bridge>(`UPDATE ${GOPEN} SET state = ?, reason = ?, done = ?, turn = ? WHERE gid = ? AND ${OPEN} AND gateway = ? AND room = ? AND state = 'forwarded' AND at <= ? RETURNING *`, state, reason, now, b.mid, b.gid, b.gateway, b.room, b.at));
    if (state === "watching") this.bm.watched(b.gid, b.gateway, b.mid, now);
  }

  /** 网关说会话还在跑 (#790): 这一回合 (等回调的这行, 或已判出错的几行) 回到等回调, 截止从 now 再算 (协议 ctxBridgeTurnOpen 看 done)。 */
  bridgeAlive(b: Bridge, now = Date.now()): void {
    this.lb?.stale(b.gid);
    this.wrote(this.sql.exec<Bridge>("UPDATE ctx_bridge SET state = 'forwarded', reason = '', done = ? WHERE gid = ? AND gateway = ? AND ((state = 'forwarded' AND mid = ?) OR (state = 'failed' AND turn = ?)) RETURNING *", now, b.gid, b.gateway, b.mid, b.turn || b.mid));
  }

  /** 盯梢 (#681) 发回一段新回复: 这一回合 (b 那次回调落定的几行) 的最近动静记到 done (内存, 最多 10 分钟落一次库, #1350); 更早还在盯的别的回合不动。 */
  bridgeSeen(b: Bridge, now = Date.now()): void {
    this.lb?.stale(b.gid);
    if (this.bm.saw(b.gid, b.gateway, b.turn || b.mid, now)) this.wrote(this.sql.exec<Bridge>(`UPDATE ${GOPEN} SET done = ? WHERE gid = ? AND ${OPEN} AND gateway = ? AND state = 'watching' AND turn = ? RETURNING *`, now, b.gid, b.gateway, b.turn || b.mid));
  }

  /** 盯梢停了: 这一回合落定为 replied。 */
  bridgeEnd(b: Bridge, now = Date.now()): void {
    this.lb?.stale(b.gid), this.bm.ended(b.gid, b.gateway, b.turn || b.mid);
    this.wrote(this.sql.exec<Bridge>(`UPDATE ${GOPEN} SET state = 'replied', done = ? WHERE gid = ? AND ${OPEN} AND gateway = ? AND state = 'watching' AND turn = ? RETURNING *`, now, b.gid, b.gateway, b.turn || b.mid));
  }

  /** 本群转发晚于 at 或落定晚于 done 的, 加上最近 at 之后还有动静的盯梢 (#681 工作状态只看最近的); 开着的与刚落定的读内存 (#21337, bridge-open.ts)。 */
  bridgeRoom(room: string, at: number, done: number): Bridge[] { return this.bm.all(this.bo.recent(at, done).filter((r) => r.room === room)); }
  /** 本群第 seq 条 @ 的全部转发。 */
  bridgesAt = (room: string, seq: number): Bridge[] => this.bm.all(this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE room = ? AND seq = ?", room, seq).toArray());
  bridgesOn = (gateway: string, since: number, limit: number): Bridge[] => this.bm.all(this.sql.exec<Bridge>("SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_mid WHERE gateway = ? AND mid != '' AND at >= ? ORDER BY at DESC LIMIT ?", gateway, since, limit).toArray()); // 网关最近的转发, 新的在前 (#1360 发送列表回落它)
  /** 所有开着的转发 (#1117 在跑回合快照): 只有排队, 等回调与盯梢中的几行, 读内存 (#21337)。 */
  openTurns = (): Bridge[] => this.opens();
  /** 有最近转发或落定的群: DO 重启后按它重建工作状态; 同 bridgeRoom 只看开着的与最近落定的。 */
  bridgeRooms(at: number, done: number): string[] { return [...new Set(this.bo.recent(at, done).map((r) => r.room))]; }

  /** 记下送达的触发; 重连补发的旧触发不回写。 */
  noteCause(gid: string, room: string, c: CtxCause): void {
    this.sql.exec(
      "INSERT INTO ctx_cause (gid, room, seq, hop) VALUES (?, ?, ?, ?) ON CONFLICT (gid, room) DO UPDATE SET seq = excluded.seq, hop = excluded.hop WHERE excluded.seq > ctx_cause.seq",
      gid,
      room,
      c.seq,
      c.hop,
    );
    this.onTasks?.(gid);
  }

  /** 种类按数据重算 (#586), 同 tokenKindOf: 只在一张清单里的产品定种类 (如 #534 时补成本地的 Hark 改成用户触发), 否则留存的种类; 既没种类也没产品的是 #534 前本机命令行颁发的; 一条 UPDATE 只写变了的行; 清单没变不再扫 (新颁发的令牌自带种类)。 */
  private fixKinds(marks: Map<string, string>): boolean {
    const arms = TOKEN_AGENT_KINDS.map((k) => [JSON.stringify(ALL_PRODUCTS.filter((p) => tokenKindOf(undefined, p) === k)), k]);
    const args = [...arms.flat(), JSON.stringify(TOKEN_AGENT_KINDS), LEGACY_KIND];
    const sig = JSON.stringify(args);
    if (marks.get(MARK_KINDS) === sig) return false;
    const want = `CASE ${arms.map(() => `WHEN ${PRODUCT} IN (SELECT value FROM json_each(?)) THEN ?`).join(" ")} WHEN ${KIND} IN (SELECT value FROM json_each(?)) THEN ${KIND} ELSE ? END`;
    this.sql.exec(`UPDATE ctx_grant SET body = json_set(body, '$.kind', ${want}) WHERE ${KIND} IS NOT ${want}`, ...args, ...args);
    this.mark(MARK_KINDS, sig);
    return true;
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
    this.put(grant, hash);
    this.cache().fresh.add(grant.id), this.saved(grant);
    this.snap();
    return { grant, token };
  }

  /** 明文令牌换成授权; 过期当不存在; 最近使用在内存按 10 分钟走, 每小时并进快照, 令牌行旧于 6 小时才重写 (#1400)。 */
  async bySecret(token: string, client: string | null, now = Date.now()): Promise<CtxGrant | null> {
    if (!token.startsWith(CTX_TOKEN_PREFIX)) return null;
    const mem = this.cache();
    const id = mem.byHash.get(await sha256(token));
    let g = id ? this.grant(id) : null;
    if (!g || g.expires <= now) return null;
    if ((!g.used || now - g.used > CTX_USED_GAP_MS) && !mem.fresh.has(g.id)) {
      // 快照里的 used 可能旧, 令牌行也可能比快照旧: 本次唤醒第一次用到这把时按主键对一次库, 两边取新的
      mem.fresh.add(g.id);
      const row = this.sql.exec<BodyRow>("SELECT body FROM ctx_grant WHERE id = ?", g.id).toArray()[0];
      if (!row) return null;
      const r = JSON.parse(row.body) as CtxGrant;
      g = (g.used ?? 0) > (r.used ?? 0) ? { ...r, used: g.used, ...(g.client ? { client: g.client } : {}) } : r;
      mem.rowUsed.set(r.id, r.used ?? 0), this.put(g);
      if (g.expires <= now) return null;
    }
    if (!g.used || now - g.used > CTX_USED_GAP_MS) {
      Object.assign(g, { used: now }, client ? { client } : {}), this.put(g), (mem.usedDirty = true);
      const ru = mem.rowUsed.get(g.id);
      if ((!ru || now - ru > CTX_USED_PERSIST_MS) && this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id).rowsWritten > 0) mem.rowUsed.set(g.id, now);
      if (now - mem.snapAt > SNAP_USED_MS) this.snap(now);
    }
    return withRootPerms(g);
  }

  /** 唤醒后第一次用到时读快照一行 (没有快照才整表读一次并写快照), 之后读令牌不再查库; 写令牌的每条路径同步改它。 */
  private cache(): Grants {
    if (this.mem) return this.mem;
    const mem: Grants = { byId: new Map(), byHash: new Map(), sorted: null, fresh: new Set(), snapAt: 0, usedDirty: false, rowUsed: new Map() };
    const raw = this.sql.exec<{ v: string }>("SELECT v FROM ctx_snap WHERE k = ?", SNAP_KEY).toArray()[0]?.v;
    if (raw) {
      const snap = JSON.parse(raw) as Snap;
      for (const [hash, g] of snap.rows) {
        mem.byId.set(g.id, freeze(withRootPerms(g)));
        mem.byHash.set(hash, g.id);
      }
      mem.snapAt = snap.at;
      return (this.mem = mem);
    }
    for (const r of this.sql.exec<{ id: string; hash: string; body: string }>("SELECT id, hash, body FROM ctx_grant").toArray()) {
      const g = freeze(withRootPerms(JSON.parse(r.body) as CtxGrant));
      mem.byId.set(r.id, g), mem.byHash.set(r.hash, r.id), mem.fresh.add(r.id), mem.rowUsed.set(r.id, g.used ?? 0);
    }
    this.mem = mem;
    this.snap();
    return mem;
  }

  /** 把内存里的整张令牌表写成快照一行; 太大就删掉快照 (之后每次唤醒整表读)。 */
  private snap(now = Date.now()): void {
    const mem = this.cache();
    const hashOf = new Map([...mem.byHash].map(([h, id]) => [id, h]));
    const rows: [string, CtxGrant][] = [...mem.byId.values()].map((g) => [hashOf.get(g.id) ?? "", g]);
    const v = JSON.stringify({ at: now, rows } satisfies Snap);
    if (v.length > SNAP_MAX_BYTES) return this.unsnap();
    this.sql.exec("INSERT INTO ctx_snap (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", SNAP_KEY, v);
    mem.snapAt = now;
    mem.usedDirty = false;
  }

  private unsnap(): void {
    this.sql.exec("DELETE FROM ctx_snap WHERE k = ?", SNAP_KEY);
  }

  private put(g: CtxGrant, hash?: string): void {
    const mem = this.cache();
    if (hash !== undefined) {
      for (const [h, id] of mem.byHash) if (id === g.id) mem.byHash.delete(h);
      mem.byHash.set(hash, g.id);
    }
    mem.byId.set(g.id, freeze(withRootPerms(structuredClone(g))));
    mem.sorted = null;
  }

  /** 令牌行刚按 g 整体写过: 记下行里的 used (本次唤醒对过库的才算数, #1400)。 */
  private saved = (g: CtxGrant): void => void (this.cache().fresh.has(g.id) && this.cache().rowUsed.set(g.id, g.used ?? 0));

  private drop(ids: Iterable<string>): void {
    const mem = this.cache();
    const gone = new Set(ids);
    for (const id of gone) mem.byId.delete(id);
    for (const [h, id] of mem.byHash) if (gone.has(id)) mem.byHash.delete(h);
    mem.sorted = null;
  }

  /** 按 id 排好的全部令牌, 冻结的共享对象; 要改先拷 (grant 返回的是可改的拷贝)。 */
  private all(): CtxGrant[] {
    const mem = this.cache();
    return (mem.sorted ??= [...mem.byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
  }

  grant(id: string): CtxGrant | null {
    const g = this.cache().byId.get(id);
    return g ? structuredClone(g) : null;
  }

  grants(uid: string): CtxGrant[] {
    return this.all().filter((g) => g.uid === uid);
  }

  /** 没过期的; 过期的由每天的清理删掉。 */
  live(now = Date.now()): CtxGrant[] {
    return this.all().filter((g) => g.expires > now);
  }

  /** 已过期的; 每天的清理逐把走吊销切点。 */
  expired(now = Date.now()): CtxGrant[] {
    return this.all().filter((g) => g.expires <= now);
  }

  /** 每天的清理 cron: 删掉过期的令牌与已不在的令牌的触发记录, 返回删了几把令牌。 */
  prune(now = Date.now()): number {
    this.lb?.stale(), this.bo.reset();
    const expired = this.expired(now).map((g) => g.id);
    // 过期的从内存里的令牌表 (快照) 挑出来按主键删, 不整表扫 json 过期时间
    let n = 0;
    for (const id of expired) if (this.sql.exec("DELETE FROM ctx_grant WHERE id = ?", id).rowsWritten > 0) n++;
    if (n > 0) {
      this.drop(expired);
      this.snap(now);
    } else if (this.cache().usedDirty) this.snap(now);
    // 已不在的令牌 (#1043): 原来四张表各用 NOT IN 子查询整表扫; 改成只按这次过期的与吊销时记下的 gid 走主键前缀删
    const gone = new Set([...expired, ...this.sql.exec<{ gid: string }>("SELECT gid FROM ctx_gone").toArray().map((r) => r.gid)]);
    for (const gid of gone) {
      for (const t of ["ctx_cause", "ctx_bridge", "ctx_session", "ctx_read"]) this.sql.exec(`DELETE FROM ${t} WHERE gid = ?`, gid);
    }
    this.sql.exec("DELETE FROM ctx_gone");
    // 上线前吊销的令牌没记进 ctx_gone: 照老办法整表扫一次, 记个标, 以后不再扫
    if (!stable(this.sql, "ctx_mark", "SELECT 1 FROM ctx_mark WHERE k = ?", MARK_ORPHANS).length) {
      for (const t of ["ctx_cause", "ctx_bridge", "ctx_session", "ctx_read"]) this.sql.exec(`DELETE FROM ${t} WHERE gid NOT IN (SELECT id FROM ctx_grant)`);
      this.mark(MARK_ORPHANS, "1");
    }
    // 超过一周的转发: 落定的走 (done) 部分索引, 还开着的 (盯梢, 转发) 走开着的部分索引, 排队的不删; 同改前 max(at, done) < 切点
    const cut = now - BRIDGE_KEEP_MS;
    this.sql.exec(`DELETE FROM ctx_bridge INDEXED BY ctx_bridge_settled WHERE ${SETTLED} AND done < ? AND at < ?`, cut, cut);
    this.sql.exec(`DELETE FROM ${GOPEN} WHERE ${OPEN} AND state != 'queued' AND max(at, done) < ?`, cut);
    this.sql.exec("DELETE FROM ctx_read INDEXED BY ctx_read_at WHERE at < ?", now - READ_KEEP_MS);
    return n;
  }

  /** 重置 (#811): 换令牌 hash 与授权体, 清掉每群对话, 下一句 @ 在各群重新开。 */
  rekey(g: CtxGrant, hash: string): void {
    if (this.sql.exec("UPDATE ctx_grant SET hash = ?, body = ? WHERE id = ?", hash, JSON.stringify(g), g.id).rowsWritten > 0) {
      this.put(g, hash), this.saved(g);
      this.snap();
    }
    this.sql.exec("DELETE FROM ctx_session WHERE gid = ?", g.id);
  }

  /** 回到群里 (#881): 清掉它在各群记下的上游对话, 下一次 @ 新开。 */
  dropSessions(gid: string): void {
    this.sql.exec("DELETE FROM ctx_session WHERE gid = ?", gid);
  }

  /** 范围是这个群 (含群里某个议题) 的令牌 (#881 连带删除)。 */
  roomGrants(room: string): CtxGrant[] {
    return this.all().filter((g) => g.scope.kind === "room" && g.scope.channel === room);
  }

  update(g: CtxGrant): void {
    if (this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id).rowsWritten > 0) {
      this.put(g), this.saved(g);
      this.snap();
    }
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
    if (gone) {
      this.drop([id]);
      this.snap();
      this.sql.exec("DELETE FROM ctx_cause WHERE gid = ?", id);
      // 转发, 对话, 跨群读照旧留到每天的清理再删 (执行记录当天还看得到), 记下 gid 免得清理整表找
      this.sql.exec("INSERT OR IGNORE INTO ctx_gone (gid) VALUES (?)", id);
    }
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
