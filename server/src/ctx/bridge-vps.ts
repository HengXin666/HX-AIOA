import type { VpsStoreReq, VpsStoreRes } from "../feed-store";
import type { Bridge, BridgeState } from "./store-schema";

// 桥接回合状态叠层 (#1648, #22729 第二步): 回调与盯梢把转发行改成 watching / replied 不再 UPDATE ctx_bridge (每回合约 2 行写),
// 库里那几行停在 forwarded, 迁移后的列 (state, reason, done, turn) 记在内存叠层 + 主人 VPS 的 pstore (切点 store.vps.call, 一回合一条记录, 带各行库里的整行);
// CtxStore 读出的行一律先叠上它, 状态判定代码不动。VPS 存不进时当场照改前写库 (同一条 UPDATE 的效果), 移出叠层。
// 实例醒来先从 VPS 拉回叠层 (Hub 构造里等它, 不读库); 开着的行装进内存时只读近 OPEN_WINDOW_MS 的 (bridge-open.ts), 那一段顺手对一遍叠层 (库里已不是那一版的移出)。
// 存进过 VPS (ctx_mark 有标) 却拉不到时为 unsure: 不再记新的, 叠层不明的 forwarded 行不判超时出错, 等下次拉到。
export const NS_BRIDGE = "aioa.ctx_bridge";
export const MARK_VPS = "bridge-vps-1648";
// 等回调的行最久开着多久 (网关说还在跑可续到最后回音后 6 小时), 多留一个钟头: 叠层用着时开着的行只装这么近的
export const OPEN_WINDOW_MS = 7 * 3_600_000;
// 存不进或拉不到之后多久再试, 期间照改前写库
const RETRY_MS = 30_000;
const PAGE = 500;
const SEP = "\u001f";
// 登记行在 VPS 的键前缀 (#1869), 回合键是 gid 开头, 不会撞
const FRESH = "\u0001f" + SEP;
// 送达过的触发 (#23241 hook 写压降): 回执 @ 派活 Agent 的那次送达记因果 (ctx_cause 同形), 一 (令牌, 群) 一条, 存叠层 + VPS 不写库; 键前缀同登记行不撞
const CAUSE = "\u0002c" + SEP;
// 回合落定时记下的该不该回执 (#1736 ctx_rcpt_due 同义): 跟着叠层里那一回合的记录走 (due[seq] = 1 / 0, at 落定时刻), 不另起记录; 移出叠层时落回 ctx_rcpt_due
export const RCPT_DUE_PUT = "INSERT INTO ctx_rcpt_due (gid, seq, due, at) VALUES (?, ?, ?, ?) ON CONFLICT (gid, seq) DO UPDATE SET due = excluded.due, at = excluded.at";
export const CAUSE_PUT = "INSERT INTO ctx_cause (gid, room, seq, hop) VALUES (?, ?, ?, ?) ON CONFLICT (gid, room) DO UPDATE SET seq = excluded.seq, hop = excluded.hop WHERE excluded.seq > ctx_cause.seq";
export type VpsCause = { gid: string; room: string; seq: number; hop: number };

// 一回合的叠层: 同一次回调落定的几行 (同令牌同网关同群), rows 是每行库里的整行 (forwarded 那一版)
// reason (#1869): 落定成 failed 的原因 (回调出错, 超时), 只在非空时带
// due (#23241): 落定时记下的该不该回执, 按行号; dueAt 是记下的时刻 (同 ctx_rcpt_due.at)
export type VpsRec = { gid: string; gateway: string; room: string; turn: string; state: BridgeState; done: number; reason?: string; rows: Record<string, Bridge>; due?: Record<string, 0 | 1>; dueAt?: number };
export type VpsCall = (req: VpsStoreReq) => Promise<VpsStoreRes>;

// 近一段开着的 (#23573): 原来按令牌 gid IN (全部令牌, 线上约 880 把) 走 gopen, 每把令牌探一次索引即使没有行, 每次约读 1.9k 返 130;
// #23573 改成递归跳读出有转发的群 (每群 1 行) 再按 (room, seq) 读 seq 之后那段; #1875 后登记行只在叠层 + VPS, 库里近一段几乎没有行, 每次读的几乎全是群枚举 (线上约 300 行/次)。
// #1925 改走开着的行按 seq 的部分索引 (ctx_bridge_oseq), 只读 seq 之后开着的那几行; 令牌在内存里筛, 结果同改前
export const OPEN_RECENT_SQL = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_oseq WHERE seq > ? AND state IN ('forwarded', 'watching', 'queued')";

/** ts 那一刻起的第一条消息的 seq (ev 主键二分, 约 20 行读); 转发行的 seq 是那条 @ 的 seq。 */
export function evSeqAt(sql: SqlStorage, ts: number): number {
  let lo = 0, hi = sql.exec<{ s: number | null }>("SELECT max(seq) AS s FROM ev").one().s ?? 0;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const r = sql.exec<{ seq: number; ts: number }>("SELECT seq, ts FROM ev WHERE seq > ? ORDER BY seq LIMIT 1", mid).toArray()[0];
    if (!r || r.ts >= ts) hi = mid;
    else lo = r.seq;
  }
  return lo;
}

const rowKey = (gid: string, seq: number) => `${gid}|${seq}`;
const setReason = (rec: VpsRec, reason: string) => void (reason ? (rec.reason = reason) : delete rec.reason);
const recKey = (gid: string, gateway: string, turn: string) => [gid, gateway, turn].join(SEP);
const causeKey = (gid: string, room: string) => `${gid}|${room}`;

export class BridgeVps {
  private readonly recs = new Map<string, VpsRec>();
  private readonly bySeq = new Map<string, string>();
  private readonly dirty = new Set<string>();
  private readonly gone = new Set<string>();
  // 登记行 (#1869): 派活转发那一行整行只在内存 + VPS (库里没有), 读写都把它当库里的行; pinned 是叠层不可用时的占坑, 只在内存, 拿到 mid 一次插入库
  private readonly fresh = new Map<string, Bridge>();
  private readonly freshDirty = new Set<string>();
  private readonly pinned = new Set<string>();
  // 送达过的触发 (#23241), 键 gid|room
  private readonly causes = new Map<string, VpsCause>();
  private readonly causeDirty = new Set<string>();
  private failedAt = Number.NEGATIVE_INFINITY;
  private loaded = false;
  private unsure_ = false;
  // 有存 VPS 的路子 (Hub 醒来拉过, 或服务层存过一次) 才记叠层; 只用 CtxStore 的地方 (单测, 工具) 照改前写库
  private armed = false;

  constructor(
    private readonly sql: SqlStorage,
    private marked: boolean,
  ) {}

  /** 能把新的迁移记进叠层: 拉回过 (或从没存过, 无可拉), 最近没存失败。 */
  can(now = Date.now()): boolean {
    return this.armed && this.loaded && !this.unsure_ && now - this.failedAt >= RETRY_MS;
  }

  /** 内存里的登记行 (库里那一版的样子, 没叠状态)。 */
  freshOf(gid: string, seq: number): Bridge | undefined {
    return this.fresh.get(rowKey(gid, seq));
  }

  /** 全部登记行, 库里那一版的样子。 */
  freshBase(): Bridge[] {
    return [...this.fresh.values()];
  }

  /** 全部登记行, 叠好状态。 */
  freshRows(): Bridge[] {
    return [...this.fresh.values()].map((r) => this.over(r));
  }

  /** 写登记行 (同整行 upsert 的结果, turn 与 live 清空): 叠层里有这行先移出 (同写库); pin 是只在内存的占坑。交回写后的行。 */
  keep(b: Bridge, pin = false): Bridge {
    const rk = rowKey(b.gid, b.seq);
    this.take([b]);
    const row: Bridge = { gid: b.gid, seq: b.seq, room: b.room, gateway: b.gateway, mid: b.mid, state: b.state, reason: b.reason, at: b.at, done: b.done, turn: "", live: "", ...(b.hold ? { hold: b.hold } : {}) };
    this.fresh.set(rk, row);
    if (pin) this.pinned.add(rk);
    else (this.pinned.delete(rk), this.freshDirty.add(rk));
    return row;
  }

  /** 登记行写进库 (叠层不可用时, 或 VPS 存不进): upsert 给 put, 移出内存; only 筛哪几行 (默认全部)。交回写了的行。 */
  land(put: (b: Bridge) => void, only: (b: Bridge) => boolean = () => true): void {
    for (const [rk, b] of [...this.fresh]) {
      if (!only(b)) continue;
      put(b);
      this.fresh.delete(rk), this.pinned.delete(rk), this.freshDirty.delete(rk);
      this.gone.add(FRESH + rk);
    }
  }

  /** 改登记行 (没在叠层回合里的): 命中 pick 的按 patch 改, 交回改后的行。 */
  patchFresh(pick: (b: Bridge) => boolean, patch: Partial<Pick<Bridge, "state" | "reason" | "done">>): Bridge[] {
    const out: Bridge[] = [];
    for (const [rk, b] of this.fresh) if (!this.bySeq.has(rk) && pick(b)) (this.fresh.set(rk, { ...b, ...patch }), this.pinned.has(rk) || this.freshDirty.add(rk), out.push(this.fresh.get(rk)!));
    return out;
  }

  /** 存进过 VPS 却没拉到: 库里 forwarded 的行可能其实已落定。 */
  get unsure(): boolean {
    return this.unsure_;
  }

  get size(): number {
    return this.bySeq.size;
  }

  /** b 那次回调把 rows (库里 forwarded, 内存里叠后也是 forwarded) 落定成 state (watching, replied, failed 带 reason, #1869), 只记叠层; 交回叠后的行。 */
  hold(rows: readonly Bridge[], b: Pick<Bridge, "gid" | "gateway" | "room" | "mid">, state: BridgeState, now: number, reason = ""): Bridge[] {
    if (!rows.length) return [];
    const k = recKey(b.gid, b.gateway, b.mid);
    // 已在叠层别的回合里的行 (重开后又落定) 先移过来, 一行只属于一个回合
    const moved = this.take(rows.filter((r) => { const o = this.bySeq.get(rowKey(r.gid, r.seq)); return o !== undefined && o !== k; }));
    const rec: VpsRec = this.recs.get(k) ?? { gid: b.gid, gateway: b.gateway, room: b.room, turn: b.mid, state, done: now, rows: {} };
    rec.state = state;
    rec.done = now;
    setReason(rec, reason);
    this.gone.delete(k);
    for (const x of rows) {
      const r = moved.get(rowKey(x.gid, x.seq)) ?? rec.rows[x.seq] ?? this.fresh.get(rowKey(x.gid, x.seq)) ?? x; // 存库里那一版 (登记行是内存里那一版)
      rec.rows[r.seq] = { ...r };
      this.bySeq.set(rowKey(r.gid, r.seq), k);
    }
    this.recs.set(k, rec);
    this.dirty.add(k);
    return this.rowsOf(rec);
  }

  /** 叠层里这一回合改成 state / done (only: 只改处在这个状态的); 不在叠层返回 null。 */
  move(gid: string, gateway: string, turn: string, patch: { state?: BridgeState; done: number }, only?: readonly BridgeState[]): VpsRec | null {
    const k = recKey(gid, gateway, turn);
    const rec = this.recs.get(k);
    if (!rec || (only && !only.includes(rec.state))) return null;
    if (patch.state) (rec.state = patch.state), setReason(rec, "");
    rec.done = patch.done;
    this.dirty.add(k);
    return rec;
  }

  /** 读出的行 (库里的) 叠上叠层; 库里已不是 forwarded 的以库里为准。 */
  over<T extends Bridge | null | undefined>(r: T): T {
    if (!r || !this.bySeq.size || r.state !== "forwarded") return r;
    const rec = this.recs.get(this.bySeq.get(rowKey(r.gid, r.seq)) ?? "");
    return rec ? { ...r, state: rec.state, reason: rec.reason ?? "", done: rec.done, turn: rec.turn } : r;
  }

  /** 这把令牌在叠层里的行号。 */
  seqs(gid: string): number[] {
    const out: number[] = [];
    for (const rec of this.recs.values()) if (rec.gid === gid) for (const s of Object.keys(rec.rows)) out.push(Number(s));
    return out;
  }

  /** 按状态写库的 SQL 尾巴: 排除这把令牌叠层里的行 (库里 forwarded, 实际已在盯或已落定); 没有叠层时为空, SQL 同改前。 */
  notIn(gid: string): string {
    return this.seqs(gid).length ? " AND seq NOT IN (SELECT value FROM json_each(?))" : "";
  }
  notInArg(gid: string): string[] {
    const s = this.seqs(gid);
    return s.length ? [JSON.stringify(s)] : [];
  }

  /** 别的写要整行写这几行: 移出叠层 (库里随那次写变成真值); 回合空了从 VPS 删。交回这些行库里的整行, 没在叠层的不给。 */
  take(rows: readonly Pick<Bridge, "gid" | "seq">[]): Map<string, Bridge> {
    const out = new Map<string, Bridge>();
    for (const r of rows) {
      const rk = rowKey(r.gid, r.seq);
      const k = this.bySeq.get(rk);
      const rec = k ? this.recs.get(k) : undefined;
      if (!k || !rec) continue;
      const b = rec.rows[r.seq];
      if (b) out.set(rk, b);
      this.landDue(rec, r.seq);
      delete rec.rows[r.seq];
      this.bySeq.delete(rk);
      if (Object.keys(rec.rows).length) this.dirty.add(k);
      else this.drop(k);
    }
    return out;
  }

  /** 库里的行没了 (清理按库里的值删了, dead 按库里的整行判): 叠层与 VPS 里一起删。 */
  prune(dead: (r: Bridge) => boolean): void {
    this.pruning = true;
    try {
      for (const rec of [...this.recs.values()]) this.take(Object.values(rec.rows).filter((b) => !this.fresh.has(rowKey(b.gid, b.seq)) && dead(b)));
    } finally {
      this.pruning = false;
    }
    // 登记行照库里的删法: 排队的不删; 删的连同叠层
    for (const [rk, b] of [...this.fresh]) if (b.state !== "queued" && dead(b)) (this.take([b]), this.fresh.delete(rk), this.pinned.delete(rk), this.freshDirty.delete(rk), this.gone.add(FRESH + rk));
  }

  /** 开着的行从库里装进内存时 (近 floor 之后的), 对一遍叠层: 那一段里库里已不是叠层记下那一版 (forwarded, 同 done) 的移出。 */
  check(db: readonly Bridge[], floor: number, gid?: string, room?: string): void {
    const m = new Map(db.map((r) => [rowKey(r.gid, r.seq), r]));
    for (const rec of [...this.recs.values()]) if ((gid === undefined || rec.gid === gid) && (room === undefined || rec.room === room)) this.take(Object.values(rec.rows).filter((b) => { if (b.seq <= floor) return false; if (this.fresh.has(rowKey(b.gid, b.seq))) return false; const r = m.get(rowKey(b.gid, b.seq)); return !r || r.state !== "forwarded" || r.done !== b.done; }));
  }

  /** 叠层用着时开着的行只从库里读近 OPEN_WINDOW_MS 的 (按 (room, seq) 索引的范围, 不扫叠层里一周的 forwarded, 不逐把令牌探索引), 顺手对一遍叠层; 没有叠层返回 null (照改前整读)。 */
  openRows(gids: readonly string[], now = Date.now()): Bridge[] | null {
    if (!this.bySeq.size && !this.fresh.size) return null;
    const floor = evSeqAt(this.sql, now - OPEN_WINDOW_MS);
    const want = new Set(gids);
    const rows = this.sql.exec<Bridge>(OPEN_RECENT_SQL, floor).toArray().filter((r) => want.has(r.gid));
    this.check(rows, floor);
    return rows;
  }

  /** 冷唤醒从边缘的底装时只补 seq 大于 floor 的开着的行 (#23111, 每群一跳); 只对这一段的叠层对一遍; 没有叠层返回 null。 */
  openSince(gids: readonly string[], floor: number): Bridge[] | null {
    if (!this.bySeq.size && !this.fresh.size) return null;
    const want = new Set(gids);
    const rows = this.sql.exec<Bridge>(OPEN_RECENT_SQL, floor).toArray().filter((r) => want.has(r.gid));
    this.check(rows, floor);
    return rows;
  }

  /** 一个群近 OPEN_WINDOW_MS 的行 (#1943 二): 按 (room, seq) 只读这个群 (开着的与落定的, 工作状态两样都看), 只对这个群的叠层对一遍; 没有叠层返回 null。 */
  roomRows(room: string, gids: readonly string[], now = Date.now()): Bridge[] | null {
    if (!this.armed && !this.bySeq.size && !this.fresh.size) return null; // 没有存 VPS 的路子也没叠层 (单测, 工具): 照整份装
    const floor = evSeqAt(this.sql, now - OPEN_WINDOW_MS);
    const want = new Set(gids);
    const rows = this.sql.exec<Bridge>("SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_rseq WHERE room = ? AND seq > ?", room, floor).toArray().filter((r) => want.has(r.gid));
    // 叠层空着 (#1943 三, 线上部署后新实例常见) 也按群读: 同整份装的 OPEN_SQL, 这个群 floor 之前还开着的一并补上
    if (!this.bySeq.size && !this.fresh.size) return rows.concat(this.sql.exec<Bridge>("SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE state IN ('forwarded', 'watching', 'queued') AND room = ? AND seq <= ?", room, floor).toArray().filter((r) => want.has(r.gid)));
    this.check(rows.filter((r) => r.state === "forwarded" || r.state === "watching" || r.state === "queued"), floor, undefined, room);
    return rows;
  }

  /** 同 openRows 只取一把令牌 (#23965): 按主键 (gid, seq) 读 floor 之后开着的, 只对这把令牌的叠层对一遍; 没有叠层返回 null。 */
  openRowsOf(gid: string, now = Date.now()): Bridge[] | null {
    if (!this.bySeq.size && !this.fresh.size) return null;
    const floor = evSeqAt(this.sql, now - OPEN_WINDOW_MS);
    const rows = this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND seq > ? AND state IN ('forwarded', 'watching', 'queued')", gid, floor).toArray();
    this.check(rows, floor, gid);
    return rows;
  }

  /** 叠层里这一回合的行, 叠好的整行。 */
  rowsOf(rec: VpsRec): Bridge[] {
    return Object.values(rec.rows).map((r) => this.over(r));
  }

  /** 叠层里的全部行, 叠好的整行。 */
  heldRows(): Bridge[] {
    return [...this.recs.values()].flatMap((rec) => this.rowsOf(rec)).concat([...this.fresh].filter(([rk]) => !this.bySeq.has(rk)).map(([, b]) => b));
  }

  /** 回合落定时记下的该不该回执 (#23241): 这一行在叠层里且能记就记进那一回合的记录 (随下次 sync 存 VPS), 返回 true; 否则 false, 调用方照写 ctx_rcpt_due。 */
  noteDue(gid: string, seq: number, due: boolean, now = Date.now()): boolean {
    const k = this.bySeq.get(rowKey(gid, seq));
    const rec = k ? this.recs.get(k) : undefined;
    if (!k || !rec || !this.can(now)) return false;
    (rec.due ??= {})[seq] = due ? 1 : 0;
    rec.dueAt = now;
    this.dirty.add(k);
    return true;
  }

  /** 叠层里记着的该不该回执; 没记为 undefined (调用方再查 ctx_rcpt_due)。 */
  dueOf(gid: string, seq: number): boolean | undefined {
    const rec = this.recs.get(this.bySeq.get(rowKey(gid, seq)) ?? "");
    const v = rec?.due?.[seq];
    return v === undefined ? undefined : v === 1;
  }

  // 行移出叠层 (别的写整行写库, 对不上库里那一版): 它的判定落回 ctx_rcpt_due, 观测照读; 留存到期的清理 (prune) 不落
  private pruning = false;
  private landDue(rec: VpsRec, seq: number): void {
    const v = rec.due?.[seq];
    if (v === undefined) return;
    delete rec.due![seq];
    if (!this.pruning) this.sql.exec(RCPT_DUE_PUT, rec.gid, seq, v, rec.dueAt ?? rec.done);
  }

  /** 记下送达的触发 (#23241, 同 ctx_cause 的 upsert: 新 seq 更大才换): 能记就只记叠层 (随 sync 存 VPS), 返回 true; 不能记返回 false, 调用方照写库。 */
  noteCause(c: VpsCause, now = Date.now()): boolean {
    if (!this.can(now)) return false;
    const k = causeKey(c.gid, c.room);
    const cur = this.causes.get(k);
    if (cur && cur.seq >= c.seq) return true;
    this.causes.set(k, { ...c });
    this.causeDirty.add(k);
    this.gone.delete(CAUSE + k);
    return true;
  }

  /** 叠层里这把令牌送达过触发的群。 */
  causesOf(gid: string): VpsCause[] {
    const out: VpsCause[] = [];
    for (const c of this.causes.values()) if (c.gid === gid) out.push(c);
    return out;
  }

  causeOf(gid: string, room: string): VpsCause | undefined {
    return this.causes.get(causeKey(gid, room));
  }

  /** 令牌没了 (吊销, 清理): 它的因果一起删; 不给 gid 时按 keep 判 (留下返回 true)。 */
  dropCauses(gid?: string, keep?: (gid: string) => boolean): void {
    for (const [k, c] of [...this.causes]) if (gid === undefined ? !keep?.(c.gid) : c.gid === gid) (this.causes.delete(k), this.causeDirty.delete(k), this.gone.add(CAUSE + k));
  }

  private drop(k: string): void {
    const rec = this.recs.get(k);
    if (rec) for (const s of Object.keys(rec.rows)) this.bySeq.delete(rowKey(rec.gid, Number(s)));
    this.recs.delete(k);
    this.dirty.delete(k);
    this.gone.add(k);
  }

  /** 记下的改动存进 VPS; 存不进的回合当场写库 (wrote 拿落库后的行), 移出叠层, 之后 RETRY_MS 内照改前写库。 */
  // land: 登记行写进库 (upsert, 存不进 VPS 时), 叠层里的行随后照改前 UPDATE
  async sync(call: VpsCall, wrote: (cur: SqlStorageCursor<Bridge>) => void, now = Date.now(), land: (b: Bridge) => void = () => undefined): Promise<void> {
    this.armed = true;
    if (!this.marked) this.loaded = true;
    if (!this.dirty.size && !this.gone.size && !this.freshDirty.size && !this.causeDirty.size) return;
    const keys = [...this.dirty];
    const gone = [...this.gone];
    const fresh = [...this.freshDirty];
    const causes = [...this.causeDirty];
    this.dirty.clear();
    this.gone.clear();
    this.freshDirty.clear();
    this.causeDirty.clear();
    try {
      const records = [...keys.flatMap((k) => { const v = this.recs.get(k); return v ? [{ key: k, value: v as unknown }] : []; }), ...fresh.flatMap((rk) => { const v = this.fresh.get(rk); return v ? [{ key: FRESH + rk, value: { fresh: v } as unknown }] : []; }), ...causes.flatMap((k) => { const v = this.causes.get(k); return v ? [{ key: CAUSE + k, value: { cause: v } as unknown }] : []; })];
      if (records.length) await call({ op: "put", records });
      // 头一次存进 VPS 后记个标 (一次性 1 行), 之后醒来才去拉
      if (records.length && !this.marked) (this.sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO NOTHING", MARK_VPS, String(now)), (this.marked = true));
      for (const k of gone) await call({ op: "delete", seg: k });
    } catch (e) {
      this.failedAt = now;
      console.warn("桥接回合状态存 VPS 失败, 照改前写库:", e instanceof Error ? e.message : String(e));
      // 登记行先进库 (整行, 库里那一版), 之后 RETRY_MS 内照改前写库; 叠层回合与没改的登记行若在 VPS 上, 下次拉回时对上库里的行
      this.land(land);
      // 因果照改前写库 (同一条 upsert), 移出叠层, 读回落库里
      for (const k of causes) {
        const c = this.causes.get(k);
        if (!c) continue;
        this.sql.exec(CAUSE_PUT, c.gid, c.room, c.seq, c.hop);
        this.causes.delete(k);
        this.gone.add(CAUSE + k);
      }
      for (const k of keys) {
        const rec = this.recs.get(k);
        if (!rec) continue;
        const seqs = Object.keys(rec.rows).map(Number);
        for (const s of seqs) this.landDue(rec, s);
        this.drop(k);
        this.gone.delete(k);
        wrote(this.sql.exec<Bridge>("UPDATE ctx_bridge SET state = ?, reason = ?, done = ?, turn = ? WHERE gid = ? AND seq IN (SELECT value FROM json_each(?)) AND state = 'forwarded' RETURNING *", rec.state, rec.reason ?? "", rec.done, rec.turn, rec.gid, JSON.stringify(seqs)));
      }
      // 删不掉的下次再删 (拉回时对不上库里的行也会删)
      for (const k of gone) if (!this.recs.has(k)) this.gone.add(k);
    }
  }

  /** 醒来拉回叠层 (存进过才拉, 不读库); 拉不到为 unsure。 */
  async load(call: VpsCall, now = Date.now()): Promise<boolean> {
    this.armed = true;
    if (!this.marked) this.loaded = true;
    if (this.loaded) return true;
    try {
      const got: VpsRec[] = [];
      const kept: Bridge[] = [];
      const causes: VpsCause[] = [];
      for (let since = 0, more = true; more; ) {
        const r = await call({ op: "list", seg: "", since, limit: PAGE });
        for (const x of r.records ?? []) {
          since = Math.max(since, x.rev);
          const v = x.value as VpsRec | null;
          const f = (x.value as { fresh?: Bridge } | null)?.fresh;
          const c = (x.value as { cause?: VpsCause } | null)?.cause;
          if (x.key.startsWith(CAUSE)) { if (c?.gid && c.room) causes.push(c); }
          else if (x.key.startsWith(FRESH) && f?.gid) kept.push(f);
          else if (v?.gid && v.turn && v.rows && Object.keys(v.rows).length) got.push(v);
        }
        more = !!r.more && !!r.records?.length;
      }
      for (const v of got) {
        const k = recKey(v.gid, v.gateway, v.turn);
        this.recs.set(k, v);
        for (const s of Object.keys(v.rows)) this.bySeq.set(rowKey(v.gid, Number(s)), k);
      }
      for (const f of kept) this.fresh.set(rowKey(f.gid, f.seq), f);
      for (const c of causes) { const k = causeKey(c.gid, c.room); const cur = this.causes.get(k); if (!cur || cur.seq < c.seq) this.causes.set(k, c); }
      this.loaded = true;
      this.unsure_ = false;
      return true;
    } catch (e) {
      this.failedAt = now;
      this.unsure_ = true;
      console.warn("桥接回合状态从 VPS 拉回失败, 叠层不明:", e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  /** unsure 时过了 RETRY_MS 再拉一次。 */
  async retry(call: VpsCall, now = Date.now()): Promise<boolean> {
    if (!this.unsure_ || now - this.failedAt < RETRY_MS) return !this.unsure_;
    return this.load(call, now);
  }
}
