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
const FLOOR_REUSE_MS = 60_000;
const OPEN_STATES = new Set(["forwarded", "watching", "queued"]);
const SEP = "\u001f";
// 登记行在 VPS 的键前缀 (#1869), 回合键是 gid 开头, 不会撞
const FRESH = "\u0001f" + SEP;

// 一回合的叠层: 同一次回调落定的几行 (同令牌同网关同群), rows 是每行库里的整行 (forwarded 那一版)
// reason (#1869): 落定成 failed 的原因 (回调出错, 超时), 只在非空时带
export type VpsRec = { gid: string; gateway: string; room: string; turn: string; state: BridgeState; done: number; reason?: string; rows: Record<string, Bridge> };
export type VpsCall = (req: VpsStoreReq) => Promise<VpsStoreRes>;

// 近一段开着的 (#23573): 原来按令牌 gid IN (全部令牌, 线上约 880 把) 走 gopen, 每把令牌探一次索引即使没有行, 每次约读 1.9k 返 130;
// 改按 (room, seq) 索引: 先跳读出有转发的群 (每群 1 行), 每群只读 seq 之后那一段 (叠层下库里这段几乎全是 forwarded), 令牌在内存里筛, 结果同改前
export const OPEN_RECENT_SQL = `WITH RECURSIVE r(room) AS (SELECT (SELECT room FROM ctx_bridge INDEXED BY ctx_bridge_rseq ORDER BY room LIMIT 1)
  UNION ALL SELECT (SELECT room FROM ctx_bridge INDEXED BY ctx_bridge_rseq WHERE room > r.room ORDER BY room LIMIT 1) FROM r WHERE r.room IS NOT NULL)
  SELECT b.* FROM r CROSS JOIN ctx_bridge AS b INDEXED BY ctx_bridge_rseq ON b.room = r.room WHERE b.seq > ? AND b.state IN ('forwarded', 'watching', 'queued')`;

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

export class BridgeVps {
  private readonly recs = new Map<string, VpsRec>();
  private readonly bySeq = new Map<string, string>();
  private readonly dirty = new Set<string>();
  private readonly gone = new Set<string>();
  // 登记行 (#1869): 派活转发那一行整行只在内存 + VPS (库里没有), 读写都把它当库里的行; pinned 是叠层不可用时的占坑, 只在内存, 拿到 mid 一次插入库
  private readonly fresh = new Map<string, Bridge>();
  private readonly freshDirty = new Set<string>();
  private readonly pinned = new Set<string>();
  private failedAt = Number.NEGATIVE_INFINITY;
  private floor: { at: number; seq: number } | null = null;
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
    const row: Bridge = { gid: b.gid, seq: b.seq, room: b.room, gateway: b.gateway, mid: b.mid, state: b.state, reason: b.reason, at: b.at, done: b.done, turn: "", live: "" };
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
      delete rec.rows[r.seq];
      this.bySeq.delete(rk);
      if (Object.keys(rec.rows).length) this.dirty.add(k);
      else this.drop(k);
    }
    return out;
  }

  /** 库里的行没了 (清理按库里的值删了, dead 按库里的整行判): 叠层与 VPS 里一起删。 */
  prune(dead: (r: Bridge) => boolean): void {
    for (const rec of [...this.recs.values()]) this.take(Object.values(rec.rows).filter((b) => !this.fresh.has(rowKey(b.gid, b.seq)) && dead(b)));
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

  /** 同 openRows 只取一把令牌 (#23965): 按主键 (gid, seq) 读 floor 之后开着的, 只对这把令牌的叠层对一遍; 没有叠层返回 null。 */
  openRowsOf(gid: string, now = Date.now()): Bridge[] | null {
    if (!this.bySeq.size && !this.fresh.size) return null;
    const floor = evSeqAt(this.sql, now - OPEN_WINDOW_MS);
    const rows = this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND seq > ? AND state IN ('forwarded', 'watching', 'queued')", gid, floor).toArray();
    this.check(rows, floor, gid);
    return rows;
  }

  /**
   * 只要一个群或一把令牌时 (#1921): 不整表装, 按 (room, seq) 或主键 (gid, seq) 读 floor 之后这个群 / 这把令牌的全部行 (开着的与落定进库的),
   * 开着的那几行同 openRows 对一遍叠层 (只对这个群 / 这把令牌的), 开着的行令牌不在 has 里的同 openRows 不算 (落定的同 ctx_bridge_settled 那句不筛); 没有叠层返回 null (调用方照改前整表装)。
   */
  sliceRows(by: "room" | "gid", key: string, has: (gid: string) => boolean, now = Date.now()): Bridge[] | null {
    if (!this.bySeq.size && !this.fresh.size) return null;
    const floor = this.floorAt(now);
    const rows = this.sql.exec<Bridge>(by === "room" ? "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_rseq WHERE room = ? AND seq > ?" : "SELECT * FROM ctx_bridge WHERE gid = ? AND seq > ?", key, floor).toArray().filter((r) => !OPEN_STATES.has(r.state) || has(r.gid));
    this.check(rows.filter((r) => OPEN_STATES.has(r.state)), floor, by === "gid" ? key : undefined, by === "room" ? key : undefined);
    return rows;
  }

  // 近 OPEN_WINDOW_MS 的起点 seq: 一分钟内复用 (一次读要好几个群 / 令牌时不每个都二分一遍); 早一分钟的起点只多读几行, 结果不变
  private floorAt(now: number): number {
    if (!this.floor || now - this.floor.at >= FLOOR_REUSE_MS || now < this.floor.at) this.floor = { at: now, seq: evSeqAt(this.sql, now - OPEN_WINDOW_MS) };
    return this.floor.seq;
  }

  /** 叠层里这一回合的行, 叠好的整行。 */
  rowsOf(rec: VpsRec): Bridge[] {
    return Object.values(rec.rows).map((r) => this.over(r));
  }

  /** 叠层里的全部行, 叠好的整行。 */
  heldRows(): Bridge[] {
    return [...this.recs.values()].flatMap((rec) => this.rowsOf(rec)).concat([...this.fresh].filter(([rk]) => !this.bySeq.has(rk)).map(([, b]) => b));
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
    if (!this.dirty.size && !this.gone.size && !this.freshDirty.size) return;
    const keys = [...this.dirty];
    const gone = [...this.gone];
    const fresh = [...this.freshDirty];
    this.dirty.clear();
    this.gone.clear();
    this.freshDirty.clear();
    try {
      const records = [...keys.flatMap((k) => { const v = this.recs.get(k); return v ? [{ key: k, value: v as unknown }] : []; }), ...fresh.flatMap((rk) => { const v = this.fresh.get(rk); return v ? [{ key: FRESH + rk, value: { fresh: v } as unknown }] : []; })];
      if (records.length) await call({ op: "put", records });
      // 头一次存进 VPS 后记个标 (一次性 1 行), 之后醒来才去拉
      if (records.length && !this.marked) (this.sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO NOTHING", MARK_VPS, String(now)), (this.marked = true));
      for (const k of gone) await call({ op: "delete", seg: k });
    } catch (e) {
      this.failedAt = now;
      console.warn("桥接回合状态存 VPS 失败, 照改前写库:", e instanceof Error ? e.message : String(e));
      // 登记行先进库 (整行, 库里那一版), 之后 RETRY_MS 内照改前写库; 叠层回合与没改的登记行若在 VPS 上, 下次拉回时对上库里的行
      this.land(land);
      for (const k of keys) {
        const rec = this.recs.get(k);
        if (!rec) continue;
        const seqs = Object.keys(rec.rows).map(Number);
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
      for (let since = 0, more = true; more; ) {
        const r = await call({ op: "list", seg: "", since, limit: PAGE });
        for (const x of r.records ?? []) {
          since = Math.max(since, x.rev);
          const v = x.value as VpsRec | null;
          const f = (x.value as { fresh?: Bridge } | null)?.fresh;
          if (x.key.startsWith(FRESH) && f?.gid) kept.push(f);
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
