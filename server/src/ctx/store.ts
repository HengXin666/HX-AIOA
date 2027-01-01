import { CTX_BRIDGE_TIMEOUT_MS, CLOUD_PRODUCTS, CTX_ID_PREFIX, CTX_PRODUCTS, TOKEN_AGENT_KINDS, tokenKindOf, CTX_TOKEN_PREFIX, withRootPerms, type CtxFilter, type CtxGrant, type CtxGrantCreate, type TokenAgentKind } from "@hx-aioa/protocol";
import { mintSecret, randomId, sha256, type Minted } from "../auth";
import { BridgeLast, bridgeLastEdge } from "./bridge-last";
import { BridgeMem, CauseMem } from "./bridge-mem";
import { BRIDGE_PK_SQL, BridgeHold, BridgeOpen, bridgeLongEdge, bridgeOpenEdge, landBridge, writeBridge } from "./bridge-open";
import { BridgeVps, CAUSE_PUT, MARK_VPS } from "./bridge-vps";
import { CTX_PREFIX_SHOWN, CTX_USED_GAP_MS } from "./constants";
import { stable } from "../schema";
import { GONE_REASON, GoneSweep, noteGoneOwner } from "./store-gone";
import { OPEN, PRODUCT, SETTLED, ctxSchema, freeze, grantBatch, markCtx, meMoved, pruneReads } from "./store-schema";

type BodyRow = { body: string };
// 令牌常驻内存 (#1043): 按 id 存冻结的授权, hash 换 id; sorted 是按 id 排好的列表, 写时作废
// fresh: 本次唤醒里 used 已对过库的令牌 (快照里的 used 可能旧); snapAt: 快照上次写的时刻; usedDirty: 内存的 used 还没进快照; rowUsed: 令牌行里存的 used (#1400)
// newer (#1626): 快照之后新颁的 (行号大于快照的 max), 唤醒时按行号补读, 改它们不重写快照, 攒到 NEWER_MAX 把才并进快照
type Grants = { byId: Map<string, CtxGrant>; byHash: Map<string, string>; sorted: CtxGrant[] | null; fresh: Set<string>; snapAt: number; usedDirty: boolean; rowUsed: Map<string, number>; newer: Set<string> };
// 令牌快照 (#1043 片6): 整张令牌表 (含 hash) 存成一行, 唤醒后读 1 行而不是 G 行; 颁发, 改, 吊销, 清理时重写, 只改 used 时最多每小时并进一次
type Snap = { at: number; rows: [string, CtxGrant][]; max?: number };
const NEWER_MAX = 16;
const SNAP_KEY = "grants";
const SNAP_USED_MS = 3_600_000;
const SNAP_MAX_BYTES = 1_500_000; // 一行太大 (DO 单行上限 2 MB) 就不存快照, 退回每次唤醒整表读
export type { Bridge, BridgeSession, BridgeState, CtxCause } from "./store-schema";
import type { Bridge, BridgeSession, BridgeState, CtxCause } from "./store-schema";
import { agentsTouch } from "./agents-touch";
export type GrantReq = CtxGrantCreate & { kind: TokenAgentKind; name: string; ttlMs: number; actions?: import("./grant-actions").GrantActions }; // actions 只能由 pluginGrantActions 产出 (#2273)
// 跨群读记录留一周, 够回看执行记录
const READ_KEEP_MS = 7 * 86_400_000;
// 转发记录留一周 (#1043): 落定 (或早已超时) 一周的行在每天的清理里删, 按令牌按群的扫描不随历史变大; 排队的不删
export const BRIDGE_KEEP_MS = 7 * 86_400_000;
// 还开着的转发 (等回调, 盯梢, 排队) 与落定的转发各一个部分索引 (#1043): 工作状态只读开着的与刚落定的, 不扫全群历史; 查询里写同一条件并用 INDEXED BY 钉住 (没有统计信息时规划器会挑按群的索引)
const GOPEN = "ctx_bridge INDEXED BY ctx_bridge_gopen";
// 一次性迁移的标记 (#1043), 桥接那条在 store-schema.ts
const MARK_ORPHANS = "orphans-1043";
const MARK_KINDS = "fix-kinds-586";
const KIND = "json_extract(body, '$.kind')";
const ALL_PRODUCTS = [...new Set<string>([...CTX_PRODUCTS, ...CLOUD_PRODUCTS])];
// #534 之前只有本机命令行颁发的令牌, 没种类也没产品的就是本地 Agent
const LEGACY_KIND: TokenAgentKind = "local";

// 外接令牌只存 hash (同 registry.ts), 过滤器按账号存; 两张表只在颁发, 吊销, 改过滤器时写
export class CtxStore {
  private mem: Grants | null = null;
  private readonly pendingIns = new Map<string, string>(); // 一次颁发里新颁的 (#1982): id → hash, 结束时连同批里的改动一次 INSERT, 不再先插后改
  readonly bm = new BridgeMem(); // 转发行的 live, 盯梢 done 与回合事实 (#2350 段数, 心跳, 取不到) 只在内存 (#1350)
  private readonly bo: BridgeOpen; // 开着的与刚落定的转发行常驻内存 (#21337), 写完交进来
  private readonly hd: BridgeHold; // 回调即落定时盯梢只记内存 (#22729)
  readonly vp: BridgeVps; // 回调与盯梢的迁移记叠层 + VPS, 库里停在 forwarded (#1648, 存取在 bridge-sync.ts)
  private readonly cm = new CauseMem(() => this.sql, (gid) => this.vp.causesOf(gid)); // 各令牌送达过触发的群 (#1718), 读防护不再每次读表; 回执送达的因果在叠层 (#23241)
  private lb_?: BridgeLast; // 各令牌最近一回合 (#1303), 冷唤醒从边缘那份接上 (#1603)
  get lb(): BridgeLast { return (this.lb_ ??= new BridgeLast(this.sql, (gid, since, now) => this.bo.ofGid(gid, since, now), (gid) => this.fr((r) => r.gid === gid))); }

  constructor(readonly sql: SqlStorage) {
    const { marks, resnap } = ctxSchema(sql);
    this.vp = new BridgeVps(sql, marks.has(MARK_VPS));
    this.gs = new GoneSweep(() => this.sql, marks, (gids, now) => { for (const g of gids) this.vp.dropCauses(g), this.cm.drop(g); this.held(this.vp.patchFresh((r) => gids.has(r.gid) && r.state === "queued", { state: "failed", reason: GONE_REASON, done: now })); }); // 登记行同库里 (#1869)
    this.hd = new BridgeHold(sql, (this.bo = new BridgeOpen(sql, (r) => this.vp.over(r), () => this.vp.heldRows(), () => this.vp.openRows([...this.cache().byId.keys()]), (gid) => this.vp.openRowsOf(gid), (floor) => this.vp.openSince([...this.cache().byId.keys()], floor), (room) => this.vp.roomRows(room, [...this.cache().byId.keys()])))); // 读防护按令牌只读它的 (#23965); 冷唤醒从边缘的底只补新的 (#23111); 工作状态按群 (#1943)
    if (this.fixKinds(marks) || resnap) this.unsnap();
  }

  private mark = (k: string, v: string): void => markCtx(this.sql, k, v);
  private readonly gs: GoneSweep; // 已不在令牌的收尾分批 (#23111)

  // 写转发行 (#1591): 内存里有这一行时只 SET 变了的列, 没有照旧整行 upsert (bridge-open.ts writeBridge); 一列没变不写库
  // 登记行 (#1869): 库里没有的新行 (与已在内存的登记行) 叠层可用时整行只记内存 + VPS, 不进库; claim 是派活判坑位后的占坑 (还没 mid), 叠层不可用时只在内存, 拿到 mid 一次插入
  bridge(b: Bridge, claim = false): void {
    this.bm.reset(b);
    const can = this.vp.can(), had = this.vp.freshOf(b.gid, b.seq), db = had || claim ? undefined : (this.bo.row(b.gid, b.seq) ?? this.sql.exec<Bridge>(BRIDGE_PK_SQL, b.gid, b.seq).toArray()[0]); // 内存不知道的行按主键读一次: 库里有就只改变了的列 (原来整行 upsert 重写各索引)
    if (had || claim || (can && !db)) {
      if (can || claim) return void (agentsTouch(), this.held([this.vp.keep(b, !can)]));
      this.vp.land(() => undefined, (r) => r.gid === b.gid && r.seq === b.seq);
      return this.land(b);
    }
    this.flushHeld();
    const cur = writeBridge(this.sql, this.vp.take([b]).get(`${b.gid}|${b.seq}`) ?? db, b); // 叠层里的行按库里那一版比 (#1648)
    if (cur) this.wrote(cur); else this.onTasks?.(b.gid);
  }

  // 写过转发行, 落库后的整行交给内存表 (开着的 #21337, 各令牌最近一回合 #1535); opens 读内存里开着的, 按 at, seq 排, 盖上瞬时字段
  private land = (b: Bridge): void => { const { cur, db } = landBridge(this.sql, b); if (cur) this.wrote(cur); else (agentsTouch(), this.held([db!])); }; // 登记行进库 (#2250): 库里已一样不写, 库里那行交给内存表
  private wrote(cur: SqlStorageCursor<Bridge>): void {
    const rows = (agentsTouch(), cur.toArray());
    this.bo.put(rows), this.lb.put(rows);
    if (this.onTasks) for (const gid of new Set(rows.map((r) => r.gid))) this.onTasks(gid);
  }
  private opens(gid?: string): Bridge[] { return this.bm.all(this.bo.opens().filter((r) => gid === undefined || r.gid === gid)); }

  session(gid: string, room: string): BridgeSession | null { return this.sql.exec<BridgeSession>("SELECT account AS accountId, project AS projectId FROM ctx_session WHERE gid = ? AND room = ?", gid, room).toArray()[0] ?? null; }

  saveSession(gid: string, room: string, s: BridgeSession): void { this.sql.exec("INSERT INTO ctx_session (gid, room, account, project) VALUES (?, ?, ?, ?) ON CONFLICT (gid, room) DO UPDATE SET account = excluded.account, project = excluded.project", gid, room, s.accountId, s.projectId); }

  /** 新开的上游对话记下, 之后进它 (#854 初始化只一次): 范围令牌记本群的 (room); 其余 (改了目标还没对话的) 记进接入目标, 期间目标被改过就不动。 */
  opened(g: CtxGrant, room: string | null, at: BridgeSession): void {
    if (room) return this.saveSession(g.id, room, at);
    const cur = this.grant(g.id);
    const t = cur?.target;
    if (cur && t && !t.projectId && t.gateway === g.target?.gateway && t.agentId === g.target.agentId && t.accountId === at.accountId) this.update({ ...cur, target: { ...t, projectId: at.projectId } });
  }

  /** 占着坑位的群 (#723): 有等回调且没过时限的转发。 */
  busyRooms(gid: string, now = Date.now()): string[] { return [...new Set(this.bo.opensOf(gid, now).filter((r) => r.gid === gid && r.state === "forwarded" && Math.max(r.at, r.done) > now - CTX_BRIDGE_TIMEOUT_MS).map((r) => r.room))]; }

  /** 它此刻在跑的群 (#723, 跨群读的任务群): 等回调或盯梢中的桥接转发, 加上 timeout 内送达过触发的群 (读写模式)。 */
  async activeRooms(gid: string, now: number, recent: (seq: number) => Promise<number>): Promise<string[]> { return (await this.tasksOf(gid, now, recent)).rooms; }
  /** activeRooms 里最早一个到期的时刻 (#1529 读副本按它让有任务群的搜索过期); 没有任务群给 0。 */
  async activeUntil(gid: string, now: number, recent: (seq: number) => Promise<number>): Promise<number> { return (await this.tasksOf(gid, now, recent)).until; }

  /** 任务群与最早到期一次算出 (#1718): 读防护与回应头共用, 送达过触发的群读内存, 每条只问一次 recent。 */
  async tasksOf(gid: string, now: number, recent: (seq: number) => Promise<number>): Promise<{ rooms: string[]; until: number }> {
    const since = now - CTX_BRIDGE_TIMEOUT_MS;
    const open = this.bo.opensOf(gid, now).filter((r) => r.gid === gid && ((r.state === "forwarded" && Math.max(r.at, r.done) > since) || (r.state === "watching" && r.done > since)));
    const caused = (await Promise.all(this.cm.of(gid).map(async (c) => ({ room: c.room, t: await recent(c.seq) })))).filter((c) => c.t > since);
    const ends = [...open.map((r) => (r.state === "forwarded" ? Math.max(r.at, r.done) : r.done)), ...caused.map((c) => c.t)];
    return { rooms: [...new Set([...open.map((r) => r.room), ...caused.map((c) => c.room)])], until: ends.length ? Math.min(...ends) + CTX_BRIDGE_TIMEOUT_MS : 0 };
  }

  onTasks?: (gid: string) => void; // 任务群可能变了 (转发行写入, 触发落库): CtxService 接到读副本作废 (#1529)
  onMe?: (gid: string) => void; // ctx/me 取自令牌行的字段变了 (群议题 #22727), 读副本作废存的 ctx/me; 只改 used 这类不算

  noteRead(gid: string, task: string, room: string, what: string, denied: string, now = Date.now()): void {
    this.sql.exec("INSERT INTO ctx_read (gid, task, room, what, denied, at) VALUES (?, ?, ?, ?, ?, ?)", gid, task, room, what, denied, now);
  }

  reads(gid: string, task: string, from: number, to: number): { room: string; what: string; denied: string; at: number }[] {
    return this.sql.exec<{ room: string; what: string; denied: string; at: number }>("SELECT room, what, denied, at FROM ctx_read WHERE gid = ? AND task = ? AND at >= ? AND at <= ? ORDER BY at LIMIT 50", gid, task, from, to).toArray();
  }

  /** 排着队的转发, 先来先到。 */
  queued(gid: string): Bridge[] { return this.bm.all(this.bo.opensOf(gid)).filter((r) => r.state === "queued"); } // 按令牌装 (#1910), 同 opens(gid)

  /** 有排队的令牌: 坑位空出来时逐把放。 */
  queuedGrants(): string[] { return [...new Set(this.bo.opens().filter((r) => r.state === "queued").map((r) => r.gid))]; }

  /** 本群在 seq 之前最近的一次转发 (#827): 新 @ 并不并进上一回合看它。 */
  bridgeBefore(gid: string, room: string, seq: number): Bridge | null { return this.bm.over(this.ov([...this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND room = ? AND seq < ? ORDER BY seq DESC LIMIT 1", gid, room, seq).toArray(), ...this.fr((r) => r.gid === gid && r.room === room && r.seq < seq)].sort((a, b) => b.seq - a.seq)[0])); }

  /** 这些令牌各自最近一回合 (#998 片5, #1199): 记住过的不再读表 (#1303, 见 bridge-last.ts)。 */
  warmLast = (instance: string): Promise<void> => Promise.all([this.lb.warm(bridgeLastEdge(instance)), this.bo.warm(bridgeOpenEdge(instance)), this.bo.warmLong(bridgeLongEdge(instance))]).then(() => undefined); // 冷唤醒装回各令牌最近一回合 (#1603) 与开着/刚落定的转发行 (#23111) 的底, Hub 构造里等它
  bridgeLatestMany(gids: readonly string[]): Map<string, Bridge> { return new Map([...this.lb.many(gids)].map(([g, b]) => [g, this.bm.over(this.vp.over(b))])); }

  bridgeOf(gid: string, seq: number): Bridge | null { return this.bm.over(this.ov(this.vp.freshOf(gid, seq) ?? this.sql.exec<Bridge>(BRIDGE_PK_SQL, gid, seq).toArray()[0])); }

  /** 本群第 seq 条 @ 的那次转发 (#712 执行记录): 一条 @ 只转给一个桥接 Agent 时一行, 多个时取最早的。 */
  bridgeAt(room: string, seq: number): Bridge | null { return this.bm.over(this.ov([...this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE room = ? AND seq = ? ORDER BY at LIMIT 1", room, seq).toArray(), ...this.fr((r) => r.room === room && r.seq === seq)].sort((a, b) => a.at - b.at)[0])); }

  /** 记下这一次转发的上游动态 (#712): 只在内存 (#1350), 读转发行时盖上。 */
  bridgeDoing(b: Bridge, live: string): void { this.bm.doing(b, live), agentsTouch(); }

  bridgeByMid(gateway: string, mid: string): Bridge | null { return mid ? this.bm.over(this.bo.byMid(gateway, mid) ?? this.ov(this.fr((r) => r.gateway === gateway && r.mid === mid)[0] ?? this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gateway = ? AND mid = ? AND mid != ''", gateway, mid).toArray()[0])) : null; }

  /** 这次回复要一起回的最早那次转发 (同一令牌同一网关同一群, 还没回, 不晚于 b); 网关把插话并成一回合时从它起收回复 (#674); 别的群是别的对话 (#723)。 */
  bridgeFirst(b: Bridge): Bridge { return this.bm.all(this.bo.opensOf(b.gid)).find((r) => r.gateway === b.gateway && r.room === b.room && r.state === "forwarded" && r.at <= b.at && r.mid !== "") ?? b; }

  /** 回复落定: 这一次与同一令牌在同一群在它之前还没回的转发一起标 (网关会把插话并成一条回复)。 */
  bridgeDone(b: Bridge, state: BridgeState, reason: string, now = Date.now(), hold = false): void {
    // 记叠层 (#1648 盯梢, #1869 落定与出错也记): 同改前 UPDATE 命中的几行 (内存里开着的, 同令牌同网关同群, 等回调, 不晚于 b), 不写库
    if (this.vp.can(now)) return void (this.held(this.vp.hold(this.bo.opensOf(b.gid, now).filter((r) => r.gid === b.gid && r.gateway === b.gateway && r.room === b.room && r.state === "forwarded" && r.at <= b.at), b, state, now, reason)), state === "watching" && this.bm.watched(b.gid, b.gateway, b.mid, now));
    this.vp.land(this.land, (r) => r.gid === b.gid); // 只在内存的占坑先进库, 同改前按状态的写一起命中
    if (hold && state === "watching") return void (this.hd.hold(b, state, now), this.bm.watched(b.gid, b.gateway, b.mid, now), this.onTasks?.(b.gid));
    this.wrote((this.flushHeld(), this.sql).exec<Bridge>(`UPDATE ${GOPEN} SET state = ?, reason = ?, done = ?, turn = ? WHERE gid = ? AND ${OPEN} AND gateway = ? AND room = ? AND state = 'forwarded' AND at <= ?${this.vp.notIn(b.gid)} RETURNING *`, state, reason, now, b.mid, b.gid, b.gateway, b.room, b.at, ...this.vp.notInArg(b.gid)));
    if (state === "watching") this.bm.watched(b.gid, b.gateway, b.mid, now);
  }

  /** 网关说会话还在跑 (#790): 这一回合 (等回调的这行, 或已判出错的几行) 回到等回调, 截止从 now 再算 (协议 ctxBridgeTurnOpen 看 done)。 */
  bridgeAlive(b: Bridge, now = Date.now()): void {
    const rec = this.vp.move(b.gid, b.gateway, b.turn || b.mid, { state: "forwarded", done: now }, ["failed", "forwarded"]); if (rec) this.held(this.vp.rowsOf(rec));
    this.held(this.vp.patchFresh((r) => r.gid === b.gid && r.gateway === b.gateway && ((r.state === "forwarded" && r.mid === b.mid) || (r.state === "failed" && r.turn === (b.turn || b.mid))), { state: "forwarded", reason: "", done: now })); // 登记行同一条 UPDATE // 叠层里判了出错 (或已重开) 的回合 (#1869) 在叠层里重开, 截止从 now 算
    this.wrote((this.flushHeld(), this.sql).exec<Bridge>(`UPDATE ctx_bridge SET state = 'forwarded', reason = '', done = ? WHERE gid = ? AND gateway = ? AND ((state = 'forwarded' AND mid = ?) OR (state = 'failed' AND turn = ?))${this.vp.notIn(b.gid)} RETURNING *`, now, b.gid, b.gateway, b.mid, b.turn || b.mid, ...this.vp.notInArg(b.gid)));
  }

  /** 盯梢 (#681) 发回一段新回复: 这一回合 (b 那次回调落定的几行) 的最近动静记到 done (内存, 最多 10 分钟落一次库, #1350); 更早还在盯的别的回合不动。 */
  bridgeSeen(b: Bridge, now = Date.now()): void {
    if (!this.bm.saw(b.gid, b.gateway, b.turn || b.mid, now)) return;
    if (this.moved(b, { done: now })) return;
    this.wrote((this.flushHeld(), this.sql).exec<Bridge>(`UPDATE ${GOPEN} SET done = ? WHERE gid = ? AND ${OPEN} AND gateway = ? AND state = 'watching' AND turn = ? RETURNING *`, now, b.gid, b.gateway, b.turn || b.mid));
  }

  /** 盯梢停了: 这一回合落定为 replied。 */
  bridgeEnd(b: Bridge, now = Date.now()): void {
    this.bm.ended(b.gid, b.gateway, b.turn || b.mid);
    if (this.moved(b, { state: "replied", done: now })) return;
    const held = this.hd.settle(b.gid, b.gateway, b.turn || b.mid, now);
    this.wrote(held ?? (this.flushHeld(), this.sql).exec<Bridge>(`UPDATE ${GOPEN} SET state = 'replied', done = ? WHERE gid = ? AND ${OPEN} AND gateway = ? AND state = 'watching' AND turn = ? RETURNING *`, now, b.gid, b.gateway, b.turn || b.mid));
  }

  flushHeld = (): void => this.hd.flush((cur) => this.wrote(cur)); // 记在内存的盯梢补写进库 (#22729)
  private ov = (r: Bridge | undefined): Bridge | null => this.vp.over(this.hd.over(r)); // 库里读出的行叠上内存的两层
  private held(rows: Bridge[]): void { this.bo.put(rows), this.lb.put(rows), rows.length && this.onTasks?.(rows[0]!.gid); } // 叠层改过的行 (没写库) 交给内存表, 同 wrote
  private moved = (b: Bridge, patch: { state?: BridgeState; done: number }): boolean => { const rec = this.vp.move(b.gid, b.gateway, b.turn || b.mid, patch, ["watching"]); return !!rec && (this.held(this.vp.rowsOf(rec)), true); }; // 叠层里盯梢中的这一回合
  memReset = (): void => this.bo.reset(true); // 底照用 (#1943); 拉回叠层后开着的行重装; 叠层只改状态不改哪行 seq 最大, 最近一回合与它的边缘底照用 (读出时照旧叠上, #1741)
  wroteRows = (cur: SqlStorageCursor<Bridge>): void => this.wrote(cur);
  landRow = (b: Bridge): void => void (landBridge(this.sql, b).cur?.toArray(), this.held([this.vp.over(b)])); // VPS 存不进: 登记行进库 (#1869, 库里已一样不写 #2250), 内存表放叠好的那版
  /** 本群转发晚于 at 或落定晚于 done 的, 加上最近 at 之后还有动静的盯梢 (#681 工作状态只看最近的); 开着的与刚落定的读内存 (#21337, bridge-open.ts)。 */
  bridgeRoom(room: string, at: number, done: number): Bridge[] { return this.bm.all(this.bo.recentRoom(room, at, done)); }
  /** 本群第 seq 条 @ 的全部转发。 */
  bridgesAt = (room: string, seq: number): Bridge[] => this.bm.all([...this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE room = ? AND seq = ?", room, seq).toArray(), ...this.fr((r) => r.room === room && r.seq === seq)].map((r) => this.ov(r)!));
  bridgesOn = (gateway: string, since: number, limit: number): Bridge[] => this.bm.all([...this.sql.exec<Bridge>("SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_gat WHERE gateway = ? AND mid != '' AND at >= ? ORDER BY at DESC LIMIT ?", gateway, since, limit).toArray(), ...this.fr((r) => r.gateway === gateway && r.mid !== "" && r.at >= since)].sort((a, b) => b.at - a.at).slice(0, limit).map((r) => this.ov(r)!)); // 网关最近的转发, 新的在前 (#1360 发送列表回落它)
  private fr(pick: (b: Bridge) => boolean): Bridge[] { return this.vp.freshBase().filter(pick); } // 库里没有的登记行 (#1869, 库里那一版), 按库里的条件筛, 读出后同库里的行一样叠上
  /** 所有开着的转发 (#1117 在跑回合快照): 只有排队, 等回调与盯梢中的几行, 读内存 (#21337)。 */
  openTurns = (): Bridge[] => this.opens();
  /** 有最近转发或落定的群: DO 重启后按它重建工作状态; 同 bridgeRoom 只看开着的与最近落定的。 */
  settledLong(since: number): Bridge[] { return this.bo.settledLong(since).filter((r) => !r.hold); } // 回执观测 (#1541); 派活统计, 没接成与回执观测都读它, 急停拦下的行 (#2605) 没派出去, 滤掉
  bridgeRooms(at: number, done: number): string[] { return [...new Set(this.bo.recent(at, done).map((r) => r.room))]; }

  /** 记下送达的触发; 重连补发的旧触发不回写。soft (#23241, 回执送达): 叠层能记就只记叠层 + VPS (调用方随后 syncBridge), 返回 true; 否则照写库返回 false。 */
  noteCause(gid: string, room: string, c: CtxCause, soft = false): boolean {
    const vps = soft && this.vp.noteCause({ gid, room, seq: c.seq, hop: c.hop });
    if (!vps) this.sql.exec(CAUSE_PUT, gid, room, c.seq, c.hop);
    this.cm.note(gid, room, c.seq), this.onTasks?.(gid);
    return vps;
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
    const db = this.sql.exec<CtxCause>("SELECT seq, hop FROM ctx_cause WHERE gid = ? AND room = ?", gid, room).toArray()[0] ?? null;
    const v = this.vp.causeOf(gid, room); // 回执送达只记在叠层的 (#23241), 同群取 seq 大的
    return v && (!db || v.seq > db.seq) ? { seq: v.seq, hop: v.hop } : db;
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
      expires: now + req.ttlMs, ...(req.actions?.length ? { actions: [...req.actions] } : {}),
    };
    if (req.product) grant.product = req.product;
    if (req.target) grant.target = req.target;
    if (req.filter) grant.filter = req.filter;
    if (req.mention) grant.mention = req.mention;
    if (req.task) grant.task = req.task;
    if (req.workspace) grant.workspace = true;
    const mem = this.cache(); // 先装内存 (没有快照时整表读并写快照), 新颁的这把才在快照之后
    const held = grantBatch.held();
    if (held) this.pendingIns.set(grant.id, hash), held.add(grant.id);
    else this.sql.exec("INSERT INTO ctx_grant (id, hash, uid, body) VALUES (?, ?, ?, ?)", grant.id, hash, uid, JSON.stringify(grant));
    this.put(grant, hash);
    mem.fresh.add(grant.id), this.saved(grant), mem.newer.add(grant.id);
    if (mem.newer.size >= NEWER_MAX) this.snap();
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
      // 行里从没记过 used 的才写一次 (第一次用, 换实例照认); 之后不再每 6 小时重写 (#1982): 快照每小时并进 used, 唤醒第一次用到按主键对库两边取新的
      if (g.joined && !mem.rowUsed.get(g.id) && this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id).rowsWritten > 0) mem.rowUsed.set(g.id, now);
      if (now - mem.snapAt > SNAP_USED_MS) this.snap(now);
    }
    return withRootPerms(g);
  }

  /** 唤醒后第一次用到时读快照一行 (没有快照才整表读一次并写快照), 之后读令牌不再查库; 写令牌的每条路径同步改它。 */
  private cache(): Grants {
    if (this.mem) return this.mem;
    const mem: Grants = { byId: new Map(), byHash: new Map(), sorted: null, fresh: new Set(), snapAt: 0, usedDirty: false, rowUsed: new Map(), newer: new Set() };
    const raw = this.sql.exec<{ v: string }>("SELECT v FROM ctx_snap WHERE k = ?", SNAP_KEY).toArray()[0]?.v;
    const snap = raw ? (JSON.parse(raw) as Snap) : null;
    // 快照没记 max (#1626 前写的) 当没有快照, 整表读一次重写
    if (snap?.max !== undefined) {
      for (const [hash, g] of snap.rows) {
        mem.byId.set(g.id, freeze(withRootPerms(g)));
        mem.byHash.set(hash, g.id);
      }
      mem.snapAt = snap.at;
    }
    for (const r of this.sql.exec<{ id: string; hash: string; body: string }>(`SELECT id, hash, body FROM ctx_grant${snap?.max !== undefined ? " WHERE rowid > ?" : ""}`, ...(snap?.max !== undefined ? [snap.max] : [])).toArray()) {
      const g = freeze(withRootPerms(JSON.parse(r.body) as CtxGrant));
      mem.byId.set(r.id, g), mem.byHash.set(r.hash, r.id), mem.fresh.add(r.id), mem.rowUsed.set(r.id, g.used ?? 0), snap?.max !== undefined && mem.newer.add(r.id);
    }
    if (snap?.max !== undefined) return (this.mem = mem);
    this.mem = mem;
    this.snap();
    return mem;
  }

  /** 把内存里的整张令牌表写成快照一行; 太大就删掉快照 (之后每次唤醒整表读)。 */
  private snap(now = Date.now()): void {
    const mem = this.cache();
    const hashOf = new Map([...mem.byHash].map(([h, id]) => [id, h]));
    const rows: [string, CtxGrant][] = [...mem.byId.values()].map((g) => [hashOf.get(g.id) ?? "", g]);
    const max = this.sql.exec<{ m: number | null }>("SELECT MAX(rowid) AS m FROM ctx_grant").one().m ?? 0;
    const v = JSON.stringify({ at: now, rows, max } satisfies Snap);
    if (v.length > SNAP_MAX_BYTES) return this.unsnap();
    this.sql.exec("INSERT INTO ctx_snap (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", SNAP_KEY, v);
    mem.snapAt = now;
    mem.usedDirty = false;
    mem.newer.clear();
  }

  private unsnap(): void {
    this.sql.exec("DELETE FROM ctx_snap WHERE k = ?", SNAP_KEY);
  }

  private put(g: CtxGrant, hash?: string): void {
    const mem = (agentsTouch(), this.cache());
    if (hash !== undefined) {
      for (const [h, id] of mem.byHash) if (id === g.id) mem.byHash.delete(h);
      mem.byHash.set(hash, g.id);
    }
    if (meMoved(mem.byId.get(g.id), withRootPerms(g))) this.onMe?.(g.id);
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
    this.flushHeld(), this.lb.stale(), this.bo.reset();
    const expired = this.expired(now).map((g) => (noteGoneOwner(this.sql, g.id, g.uid, now), g.id));
    // 过期的从内存里的令牌表 (快照) 挑出来按主键删, 不整表扫 json 过期时间
    let n = 0;
    for (const id of expired) if (this.sql.exec("DELETE FROM ctx_grant WHERE id = ?", id).rowsWritten > 0) n++;
    if (n > 0) {
      this.drop(expired);
      this.snap(now);
    } else if (this.cache().usedDirty) this.snap(now);
    this.gs.daily(expired, now); // 已不在的令牌: 划到期线只收一批, 其余摊进半小时清理 (#23111, store-gone.ts)
    // 上线前吊销的令牌没记进 ctx_gone: 照老办法整表扫一次, 记个标, 以后不再扫
    if (!stable(this.sql, "ctx_mark", "SELECT 1 FROM ctx_mark WHERE k = ?", MARK_ORPHANS).length) {
      for (const t of ["ctx_cause", "ctx_bridge", "ctx_session", "ctx_read"]) this.sql.exec(`DELETE FROM ${t} WHERE gid NOT IN (SELECT id FROM ctx_grant)`);
      this.vp.dropCauses(undefined, (gid) => this.cache().byId.has(gid));
      this.cm.drop();
      this.mark(MARK_ORPHANS, "1");
    }
    // 超过一周的转发: 落定的走 (done) 部分索引, 还开着的 (盯梢, 转发) 走开着的部分索引, 排队的不删; 同改前 max(at, done) < 切点
    const cut = now - BRIDGE_KEEP_MS;
    this.vp.prune((r) => Math.max(r.at, r.done) < cut);
    this.sql.exec(`DELETE FROM ctx_bridge INDEXED BY ctx_bridge_settled WHERE ${SETTLED} AND done < ? AND at < ?`, cut, cut);
    this.sql.exec(`DELETE FROM ${GOPEN} WHERE ${OPEN} AND state != 'queued' AND max(at, done) < ?`, cut);
    pruneReads(this.sql, now, READ_KEEP_MS); // 按每天记下的 rowid 切点删 (#1868), 不再为它多维护一个 (at) 索引
    return n;
  }

  /** 半小时清理: 到期的已不在令牌接着收一批 (#23111)。 */
  sweepGone(limit?: number): number { return this.gs.sweep(limit); }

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

  // 一次颁发里 (#1626, grantBatch) 只改内存, 结束时 flushGrants 每把写一次行; 快照之后新颁的改了不重写快照 (唤醒按行号补读)
  update(g: CtxGrant): void {
    const held = grantBatch.held();
    if (held) return void (this.cache().byId.has(g.id) && (this.put(g), held.add(g.id)));
    if (this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id).rowsWritten > 0) {
      this.put(g), this.saved(g);
      if (!this.cache().newer.has(g.id)) this.snap();
    }
  }

  batchGrants = <T>(fn: () => Promise<T>): Promise<T> => grantBatch.run(fn, (ids) => {
    const mem = this.cache();
    const done = [...ids].flatMap((id) => {
      const g = mem.byId.get(id), h = this.pendingIns.get(id);
      this.pendingIns.delete(id);
      const w = !g ? 0 : h !== undefined ? this.sql.exec("INSERT INTO ctx_grant (id, hash, uid, body) VALUES (?, ?, ?, ?)", id, h, g.uid, JSON.stringify(g)).rowsWritten : this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), id).rowsWritten;
      return g && w > 0 ? [g] : [];
    });
    for (const g of done) this.saved(g);
    if (done.some((g) => !mem.newer.has(g.id))) this.snap();
  });

  /** 第一次用上 (#1545 接口用): 先在内存记下 joined, 并发进来的同一把不会再接入一次; 已接入过返回 false。写库交给 joinedSave。 */
  claim(g: CtxGrant, now = Date.now()): boolean {
    if (g.joined || this.grant(g.id)?.joined) return false;
    g.joined = now;
    this.put(g);
    return true;
  }

  /** claim 之后一次写令牌行 (joined, 头像, used)。快照只在上次重写晚于这次 used 时才重写: 否则快照里这把还没有 used, 唤醒后第一次用会按主键对一次库拿到行里的 joined (bySecret)。 */
  joinedSave(g: CtxGrant): void {
    if (this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id).rowsWritten === 0) return;
    const mem = this.cache();
    this.put(g), this.saved(g), (mem.usedDirty = true);
    if (mem.snapAt >= (g.used ?? 0) && !mem.newer.has(g.id)) this.snap();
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
    const held = this.pendingIns.has(id) && this.cache().byId.get(id)?.uid === uid && this.pendingIns.delete(id); // 同一次颁发里还没落库的 (#1982)
    const gone = held || this.sql.exec("DELETE FROM ctx_grant WHERE id = ? AND uid = ?", id, uid).rowsWritten > 0;
    if (gone) {
      this.drop([id]);
      this.snap();
      this.sql.exec("DELETE FROM ctx_cause WHERE gid = ?", id), this.vp.dropCauses(id), this.cm.drop(id);
      // 转发, 对话, 跨群读照旧留到每天的清理再删 (执行记录当天还看得到), 记下 gid 免得清理整表找
      this.sql.exec("INSERT OR IGNORE INTO ctx_gone (gid, at) VALUES (?, ?)", id, Date.now()), noteGoneOwner(this.sql, id, uid);
    }
    return gone;
  }

  filter = (uid: string, id: string): CtxFilter | null => { const row = this.sql.exec<BodyRow>("SELECT body FROM ctx_filter WHERE uid = ? AND id = ?", uid, id).toArray()[0]; return row ? (JSON.parse(row.body) as CtxFilter) : null; };
  filters = (uid: string): CtxFilter[] => this.sql.exec<BodyRow>("SELECT body FROM ctx_filter WHERE uid = ? ORDER BY id", uid).toArray().map((r) => JSON.parse(r.body) as CtxFilter);
  saveFilter = (uid: string, f: CtxFilter): void => void this.sql.exec("INSERT INTO ctx_filter (uid, id, body) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET body = excluded.body", uid, f.id, JSON.stringify(f));
  deleteFilter = (uid: string, id: string): boolean => this.sql.exec("DELETE FROM ctx_filter WHERE uid = ? AND id = ?", uid, id).rowsWritten > 0;
}
