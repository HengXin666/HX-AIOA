import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS } from "@hx-aioa/protocol";
import type { Bridge } from "./store";
import { OPEN_WINDOW_MS } from "./bridge-vps";
export { BridgeHold } from "./bridge-hold";

// 开着的与刚落定的转发行常驻内存 (#21337 P6): 回调与盯梢每次改回合卡都要重算本群工作状态 (bridgeRoom), 原来每次按 ctx_bridge_open 读本群全部开着的行 (线上约 31 行/次);
// 写 ctx_bridge 的都在 CtxStore 里, 每处写完把落库后的行 (RETURNING) 交给这里, 读的地方 (工作状态, 排队, 坑位, 回调按 mid 找) 不再读表;
// 换实例 (休眠, 部署) 内存清空, 头一次读开着的 (ctx_bridge_gopen) 与近 KEEP 内落定的 (ctx_bridge_settled) 两句装满; 清理删行时整个作废。
const OPEN_STATES = new Set(["forwarded", "watching", "queued"]);
// 落定的留多久: 工作状态最多看 timeout + show 之前 (refreshWork 与 warm 的窗口), 多留一个 show 防时钟边界
export const SETTLED_KEEP_MS = CTX_BRIDGE_TIMEOUT_MS + 2 * CTX_WORK_SHOW_MS;
const SNAP_SKEW_MS = 5_000; // 补落定时往前多读一点, 盖住存下那一刻同毫秒落定的
const OPEN_SQL = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE state IN ('forwarded', 'watching', 'queued')";
const SETTLED_SQL = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_settled WHERE state IN ('replied', 'failed') AND done > ?";

// 冷唤醒的底 (#23111): 内存里开着的与刚落定的行存一份到边缘缓存 (Cache API, 不占 DO 行), 每次落库后跟着存;
// 换实例时先装回来, 只补存下之后的变化: 落定晚于存下时刻的 (ctx_bridge_settled 范围读) 与 seq 大于底里最大 seq 的新行 (按群序索引, 每群一跳),
// 不再整窗读 35 分钟落定与 7 小时开着的行。底过期 (超过落定窗口), 版本不对, 没有叠层或清理删过行时照旧整读。
const SNAP_V = 1;
export type OpenSnap = { v: number; at: number; from: number; top: number; open: Bridge[]; settled: Bridge[] };
export type OpenEdge = { get(): Promise<OpenSnap | null>; put(s: OpenSnap): Promise<void>; drop(): Promise<void> };
// 回执观测 3 天落定窗口的底 (#1972): 原来每次冷唤醒头一次整读 3 天内落定的 (线上约 426 行), 拉回叠层 (memReset) 后再整读一遍;
// 存一份到边缘, 换实例时装回来只补存下之后落定的 (ctx_bridge_settled 范围读) 与叠层里落定的; 清理删行时丢掉
const LONG_V = 1;
export type LongSnap = { v: number; at: number; from: number; rows: Bridge[] };
export type LongEdge = { get(): Promise<LongSnap | null>; put(s: LongSnap): Promise<void>; drop(): Promise<void> };

export const isOpen = (b: Pick<Bridge, "state">): boolean => OPEN_STATES.has(b.state);
const keyOf = (b: Pick<Bridge, "gid" | "seq">) => `${b.gid}|${b.seq}`;
const byAtSeq = (a: Bridge, b: Bridge) => a.at - b.at || a.seq - b.seq;

export class BridgeOpen {
  private open: Map<string, Bridge> | null = null;
  private settled = new Map<string, Bridge>();
  // 内存里落定的行覆盖到哪个时刻之后 (更早落定的不在内存, 问到就回库里读)
  private from = Infinity;
  // 回执观测的长窗口 (#1541, 3 天内落定的): 头一次读一遍, 之后靠 put 跟上写入, 不再每次整窗读; 清理删行时一起作废
  private long: { from: number; rows: Map<string, Bridge> } | null = null;
  private longEdge: LongEdge | null = null;
  private longSeed: LongSnap | null = null;
  private longHeld = false; // 拉回叠层后还没补上叠层里落定的
  private longDirty = false;
  private longEpoch = 0; // 清理删行的次数: 排队存时记下, 轮到时变了就不存
  // 整表没装时按令牌装过的开着的行 (#23965), 同整表一样靠 put 跟上写入; 整表装上或清理时丢掉
  private byGid = new Map<string, Map<string, Bridge>>();
  private edge: OpenEdge | null = null;
  private seed: OpenSnap | null = null;
  private top = 0; // 内存里见过的最大 seq, 存进底: 换实例时只补比它新的行
  private q: Promise<void> = Promise.resolve();
  private dirty = false;
  // #1943 二: 没有底时只装开着的; 装时叠层判成落定的先记着, 近 KEEP 内落定的那份头一次真要时 (全部群工作状态) 才扫, 按原顺序接上
  private overSettled: Bridge[] = [];
  // 整表落定的没装时按群装过的 (在线状态帧只问一个群), 同样靠 put 跟上写入
  // 拉回叠层重装前装全的落定的 (#1943 三): 库里的行没变 (之后的写入靠 put 跟上), 重装时重新叠上叠层照用, 不再整读第二遍
  private prev: { from: number; rows: Map<string, Bridge> } | null = null;
  private byRoom = new Map<string, { from: number; open: Map<string, Bridge>; settled: Map<string, Bridge> }>();

  // over: 库里读出的行叠上桥接叠层 (#1648, 库里 forwarded 实际已落定的); held: 叠层里叠好的整行 (落定的不在 ctx_bridge_settled 里, 按它补)
  constructor(
    private readonly sql: SqlStorage,
    private readonly over: (r: Bridge) => Bridge = (r) => r,
    private readonly held: () => Bridge[] = () => [],
    private readonly openRecent: () => Bridge[] | null = () => null,
    private readonly openRecentOf: (gid: string) => Bridge[] | null = () => null,
    private readonly openSince: (floor: number) => Bridge[] | null = () => null,
    private readonly roomRecent: (room: string) => Bridge[] | null = () => null,
  ) {}

  /** 冷唤醒 (Hub 构造里) 装边缘那份当底; 没有, 过期或版本不对就不用, 头一次读照旧整读。 */
  async warm(edge: OpenEdge | null, now = Date.now()): Promise<void> {
    this.edge = edge;
    if (!edge || this.open) return;
    const s = await edge.get().catch(() => null);
    if (s?.v === SNAP_V && now - s.at < SETTLED_KEEP_MS && !this.open) this.seed = s;
  }

  /** 冷唤醒装回 3 天落定窗口的底 (#1972); 没有或版本不对就不用, 头一次读照旧整读。 */
  async warmLong(edge: LongEdge | null): Promise<void> {
    this.longEdge = edge;
    if (!edge || this.long) return;
    const s = await edge.get().catch(() => null);
    if (s?.v === LONG_V && !this.long) this.longSeed = s;
  }

  /** 等边缘那份写完 (单测用)。 */
  idle(): Promise<void> {
    return this.q;
  }

  /** 这把令牌开着的行, 按 at, seq 排 (#23965): 内存装着就筛; 没装着只读这把令牌的那几行, 读防护 (任务群) 不为一把令牌整表装; 结果同 opens() 里筛它。 */
  opensOf(gid: string, now = Date.now()): Bridge[] {
    if (this.open) return this.opens(now).filter((r) => r.gid === gid);
    let open = this.byGid.get(gid);
    if (!open) {
      const recent = this.openRecentOf(gid);
      const rows = recent?.concat(this.held().filter((r) => r.gid === gid)) ?? this.sql.exec<Bridge>(`${OPEN_SQL} AND gid = ?`, gid).toArray();
      open = new Map<string, Bridge>();
      for (const r of rows.map(this.over)) if (isOpen(r)) open.set(keyOf(r), { ...r }); // 同 load(): 落定的不进开着的表
      this.byGid.set(gid, open);
    }
    return [...open.values()].sort(byAtSeq);
  }

  private load(now: number): Map<string, Bridge> {
    if (this.open) return this.open;
    // 底只在装成了才用掉 (#1943): 叠层还没拉回时 fromSeed 补不了, 底留着, 拉回后 memReset 重装照用它; 过期的丢掉
    const seed = this.seed;
    if (seed && now - seed.at >= SETTLED_KEEP_MS) this.seed = null;
    if (seed && this.seed && this.fromSeed(seed, now)) return (this.seed = null), this.save(), this.open!;
    this.byGid.clear();
    this.byRoom.clear();
    const open = new Map<string, Bridge>();
    // 叠层用着时只读近一段开着的 (recent), 更早的叠层行按叠层补上; 近 KEEP 内落定的不在这里扫 (#1943 二: 只问开着的不付落定那份)
    const rows = this.openRecent()?.concat(this.held()) ?? this.sql.exec<Bridge>(OPEN_SQL).toArray();
    this.overSettled = [];
    for (const r of rows.map(this.over)) {
      if (isOpen(r)) open.set(keyOf(r), { ...r });
      else this.overSettled.push({ ...r });
    }
    this.open = open;
    this.top = Math.max(0, ...[...open.values(), ...this.overSettled].map((r) => r.seq));
    return open;
  }

  // 近 KEEP 内落定的: 头一次真要时读 ctx_bridge_settled, 接上装开着的时叠层判成落定的, 再接装后写进来的 (put); 结果与顺序同改前 load 一次装好
  private ensureSettled(now: number): void {
    const open = this.load(now);
    if (this.from !== Infinity) return;
    this.from = now - SETTLED_KEEP_MS;
    const later = this.settled;
    const prev = this.prev && this.prev.from <= this.from ? this.prev : null;
    this.prev = null;
    this.settled = prev
      ? new Map([...prev.rows.values()].map(this.over).filter((r) => !isOpen(r) && r.done > this.from && !open.has(keyOf(r))).map((r) => [keyOf(r), { ...r }]))
      : new Map(this.sql.exec<Bridge>(SETTLED_SQL, this.from).toArray().map((r) => [keyOf(r), { ...r }]));
    for (const r of this.overSettled) if (r.done > this.from && !open.has(keyOf(r))) this.settled.set(keyOf(r), r);
    for (const [k, r] of later) this.settled.set(k, r);
    this.overSettled = [];
    this.top = Math.max(this.top, ...[...this.settled.values()].map((r) => r.seq));
    this.save();
  }

  /** 从底装 (#23111): 底里的行 + 存下之后落定的 + seq 比底新的; 结果同整读 (开着的仍按 7 小时窗口与在的令牌筛)。没有叠层 (补不了新行) 返回 false。 */
  private fromSeed(seed: OpenSnap, now: number): boolean {
    const fresh = this.openSince(seed.top);
    if (!fresh) return false;
    this.byGid.clear();
    this.from = seed.from;
    const open = new Map<string, Bridge>();
    const settled = new Map(seed.settled.map((r) => [keyOf(r), { ...r }]));
    const cut = now - OPEN_WINDOW_MS;
    const lay = (r: Bridge) => (isOpen(r) ? (open.set(keyOf(r), { ...r }), settled.delete(keyOf(r))) : (open.delete(keyOf(r)), r.done > this.from && settled.set(keyOf(r), { ...r })));
    // 排队的按主键再读一次 (几行): 放行时只改 at 与状态, 补落定与补新行都盖不到; 只在内存的登记行随叠层 (held) 补上
    for (const r of seed.open) if (r.at > cut) for (const b of r.state === "queued" ? this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND seq = ?", r.gid, r.seq).toArray() : [r]) lay(this.over(b));
    for (const r of this.sql.exec<Bridge>(SETTLED_SQL, seed.at - SNAP_SKEW_MS).toArray()) lay(r);
    for (const r of fresh.concat(this.held()).map(this.over)) lay(r);
    this.settled = settled;
    this.open = open;
    this.top = Math.max(seed.top, ...fresh.map((r) => r.seq));
    this.trim(now);
    return true;
  }

  /** 内存表存一份到边缘: 排成一队, 写的时候取最新的一版, 连着几次落库只多存一次。 */
  private save(): void {
    const edge = this.edge;
    if (!edge || !this.open || this.from === Infinity || this.dirty) return; // 落定的没装全不存 (底要整份)
    this.dirty = true;
    this.q = this.q.then(() => {
      this.dirty = false;
      if (!this.open || this.from === Infinity) return;
      return edge.put({ v: SNAP_V, at: Date.now(), from: this.from, top: this.top, open: [...this.open.values()], settled: [...this.settled.values()] });
    }).catch(() => undefined);
  }

  // 落定晚于 since 的: 库里 ctx_bridge_settled 的加叠层里落定的
  private settledSql(since: number): Bridge[] {
    const rows = this.sql.exec<Bridge>(SETTLED_SQL, since).toArray();
    for (const r of this.held()) if (!isOpen(r) && r.done > since) rows.push(r);
    return rows;
  }

  /** 内存装着时, 落库后的行 (整行) 交进来; 没装着就不用管, 下次读时从库里装。 */
  put(rows: readonly Bridge[]): void {
    for (const r of rows) {
      const g = this.byGid.get(r.gid);
      if (g && isOpen(r)) g.set(keyOf(r), { ...r });
      else g?.delete(keyOf(r));
      const m = this.byRoom.get(r.room);
      if (m && isOpen(r)) (m.open.set(keyOf(r), { ...r }), m.settled.delete(keyOf(r)));
      else if (m) (m.open.delete(keyOf(r)), m.settled.set(keyOf(r), { ...r }));
    }
    if (this.long) {
      for (const r of rows) if (isOpen(r) || r.done <= this.long.from) this.long.rows.delete(keyOf(r)); else this.long.rows.set(keyOf(r), { ...r });
      this.saveLong();
    }
    if (this.prev) for (const r of rows) if (isOpen(r)) this.prev.rows.delete(keyOf(r)); else this.prev.rows.set(keyOf(r), { ...r });
    if (!this.open) return;
    for (const r of rows) this.top = Math.max(this.top, r.seq);
    this.save();
    for (const r of rows) {
      const k = keyOf(r);
      if (isOpen(r)) {
        this.open.set(k, { ...r });
        this.settled.delete(k);
      } else {
        this.open.delete(k);
        this.settled.set(k, { ...r });
      }
    }
  }

  /** 删过行 (清理): 整个作废, 下次读重装。 */
  reset(keepEdge = false): void {
    // 拉回叠层后重装 (keepEdge, #1943): 库里的行没删, 边缘的底与手里的底照用 (fromSeed 读出时重新叠上叠层); 原来每次冷唤醒拉回叠层都把底丢了, 次次整读近 35 分钟落定的
    if (!keepEdge) {
      this.seed = null;
      const edge = this.edge;
      if (edge) this.q = this.q.then(() => edge.drop()).catch(() => undefined);
    }
    this.prev = keepEdge && this.from !== Infinity ? { from: this.from, rows: this.settled } : keepEdge ? this.prev : null;
    this.open = null;
    this.byGid.clear();
    this.byRoom.clear();
    this.overSettled = [];
    if (keepEdge) this.longHeld = !!this.long; // 拉回叠层 (#1972): 库里的行没变, 3 天那份留着, 下次读补上叠层里落定的
    else {
      (this.long = null), (this.longSeed = null), this.longEpoch++;
      const edge = this.longEdge;
      if (edge) this.q = this.q.then(() => edge.drop()).catch(() => undefined);
    }
    this.settled = new Map();
    this.from = Infinity;
  }

  /** 内存里的这一行 (落库后的整行); 没装着或不在内存 (冷的旧行) 返回 undefined, 调用方当作不知道。 */
  row(gid: string, seq: number): Bridge | undefined {
    const k = keyOf({ gid, seq });
    return this.open?.get(k) ?? this.settled.get(k);
  }

  /** 这把令牌在内存里的行 (开着的与落定的, bridge-last 冷唤醒拿边缘那份当底时并上, #1603); 内存没盖住 since 之后的落定返回 null。 */
  ofGid(gid: string, since: number, now = Date.now()): Bridge[] | null {
    this.ensureSettled(now); // bridge-last 有底时才问 (#1603), 同改前要整份落定的
    const open = this.load(now);
    if (since < this.from) return null;
    return [...open.values(), ...this.settled.values()].filter((r) => r.gid === gid);
  }

  /** 开着的行 (排队, 等回调, 盯梢中), 按 at, seq 排。 */
  opens(now = Date.now()): Bridge[] {
    return [...this.load(now).values()].sort(byAtSeq);
  }

  /** 落定时间晚于 since 的行; 内存没覆盖到 since 返回 null (调用方回库里读)。 */
  settledSince(since: number, now = Date.now()): Bridge[] | null {
    this.ensureSettled(now);
    if (since < this.from) return null;
    this.trim(now);
    return [...this.settled.values()].filter((r) => r.done > since);
  }

  /** 落定时间晚于 since 的行 (回执观测, 窗口 3 天): 内存没覆盖到 since 时读一遍库, 之后靠写入跟上; 窗口外的顺手移出内存。 */
  settledLong(since: number): Bridge[] {
    if (!this.long || since < this.long.from) {
      this.long = this.longFromSeed(since) ?? { from: since, rows: new Map(this.settledSql(since).map((r) => [keyOf(r), { ...r }])) };
      this.longHeld = false;
      this.saveLong();
    } else if (this.longHeld) {
      for (const r of this.held()) if (!isOpen(r) && r.done > this.long.from) this.long.rows.set(keyOf(r), { ...r });
      this.longHeld = false;
      this.saveLong();
    }
    const long = this.long;
    if (since > long.from) {
      for (const [k, r] of long.rows) if (r.done <= since) long.rows.delete(k);
      long.from = since;
    }
    return [...long.rows.values()];
  }

  // 从边缘的底装 (#1972): 底里 since 之后落定的, 补存下之后落定的 (库里与叠层里), 去掉现在开着的; 结果同整读。底盖不住 since 返回 null
  private longFromSeed(since: number): { from: number; rows: Map<string, Bridge> } | null {
    const s = this.longSeed;
    this.longSeed = null;
    if (!s || since < s.from) return null;
    const rows = new Map(s.rows.filter((r) => r.done > since).map((r) => [keyOf(r), { ...r }]));
    for (const r of this.settledSql(s.at - SNAP_SKEW_MS)) if (r.done > since) rows.set(keyOf(r), { ...r });
    for (const r of this.opens()) rows.delete(keyOf(r)); // 存下之后又开着的 (落定后再盯梢)
    return { from: since, rows };
  }

  private saveLong(): void {
    const edge = this.longEdge;
    if (!edge || !this.long || this.longDirty) return;
    this.longDirty = true;
    const epoch = this.longEpoch;
    this.q = this.q.then(() => {
      this.longDirty = false;
      const long = this.long;
      if (!long || epoch !== this.longEpoch) return;
      return edge.put({ v: LONG_V, at: Date.now(), from: long.from, rows: [...long.rows.values()] });
    }).catch(() => undefined);
  }

  /** 工作状态的窗口 (bridgeRoom / bridgeRooms 同一套, 原 SQL 的条件): 开着的按 at 与盯梢动静筛, 加 min(at, done) 之后落定的, 按 at 排; 内存没覆盖到这么早的落定才回库里读。 */
  recent(at: number, done: number, now = Date.now()): Bridge[] {
    const opens = this.opens(now).filter((r) => r.at > at || r.done > done || ((r.state === "watching" || r.state === "forwarded") && r.done > at) || r.state === "queued");
    const settled = this.settledSince(Math.min(at, done), now) ?? this.settledSql(Math.min(at, done));
    return [...opens, ...settled.filter((r) => r.at > at || r.done > done)].sort((a, b) => a.at - b.at);
  }

  /** 同 recent(at, done) 里本群的 (#1943 二): 落定的整份装着就筛; 没装着只读这个群近一段的行 (开着的, 近 KEEP 内落定的, 叠层补上), 结果与顺序同整份装后筛这个群。 */
  recentRoom(room: string, at: number, done: number, now = Date.now()): Bridge[] {
    const since = Math.min(at, done);
    if (this.open && this.from !== Infinity) return this.recent(at, done, now).filter((r) => r.room === room);
    let m = this.byRoom.get(room);
    if (!m || since < m.from) {
      const rows = this.roomRecent(room);
      if (!rows) return this.recent(at, done, now).filter((r) => r.room === room);
      const from = now - SETTLED_KEEP_MS;
      m = { from, open: new Map(), settled: new Map() };
      // 顺序同整份装: 库里落定的按 (done, 主键) (ctx_bridge_settled 的序), 再库里开着的按 (seq, gid) 叠上, 再叠层的
      const pk = (a: Bridge, b: Bridge) => (a.gid < b.gid ? -1 : a.gid > b.gid ? 1 : a.seq - b.seq);
      const ordered = [...rows.filter((r) => !isOpen(r)).sort((a, b) => a.done - b.done || pk(a, b)), ...rows.filter(isOpen).sort((a, b) => a.seq - b.seq || pk(a, b)), ...this.held().filter((r) => r.room === room)];
      for (const r of ordered.map(this.over)) if (isOpen(r)) m.open.set(keyOf(r), { ...r }); else if (r.done > from) m.settled.set(keyOf(r), { ...r });
      if (since < from) return this.recent(at, done, now).filter((r) => r.room === room);
      this.byRoom.set(room, m);
    }
    const opens = [...m.open.values()].sort(byAtSeq).filter((r) => r.at > at || r.done > done || ((r.state === "watching" || r.state === "forwarded") && r.done > at) || r.state === "queued");
    const settled = [...m.settled.values()].filter((r) => r.done > since);
    return [...opens, ...settled.filter((r) => r.at > at || r.done > done)].sort((a, b) => a.at - b.at);
  }

  /** 回调按网关消息 id 找: 开着的与刚落定的里找, 找不到返回 undefined (调用方回库里读); 整表没装时只看按令牌装过的, 不为一次回调整表装 (#1910), 调用方按 (gateway, mid) 读一行。 */
  byMid(gateway: string, mid: string): Bridge | undefined {
    for (const r of this.open?.values() ?? [...this.byGid.values()].flatMap((m) => [...m.values()])) if (r.gateway === gateway && r.mid === mid) return r;
    for (const r of this.settled.values()) if (r.gateway === gateway && r.mid === mid) return r;
    return undefined;
  }

  // 落定太久的移出内存, 覆盖起点跟着往后挪
  private trim(now: number): void {
    const cut = now - SETTLED_KEEP_MS;
    if (cut <= this.from) return;
    for (const [k, r] of this.settled) if (r.done <= cut) this.settled.delete(k);
    this.from = cut;
  }
}

// 整行 upsert 写的列 (主键之外), writeBridge 按它比出变了的
const COLS = ["room", "gateway", "mid", "state", "reason", "at", "done"] as const;
const UPSERT = "INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done, hold) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (gid, seq) DO UPDATE SET room = excluded.room, gateway = excluded.gateway, mid = excluded.mid, state = excluded.state, reason = excluded.reason, at = excluded.at, done = excluded.done, turn = '', live = '', hold = excluded.hold RETURNING *";

/** 写一行转发 (#1591): 知道库里现行 (cur) 就只 SET 变了的列 (turn, live 非空才清), SQLite 只重写碰到的索引; 不知道就整行 upsert; 落库结果同整行 upsert。一列没变返回 null, 不写库。 */
export function writeBridge(sql: SqlStorage, cur: Bridge | undefined, b: Bridge): SqlStorageCursor<Bridge> | null {
  if (!cur) return sql.exec<Bridge>(UPSERT, b.gid, b.seq, b.room, b.gateway, b.mid, b.state, b.reason, b.at, b.done, b.hold ?? "");
  const set: [string, string | number][] = COLS.filter((k) => cur[k] !== b[k]).map((k) => [k, b[k]]);
  for (const k of ["turn", "live"] as const) if (cur[k]) set.push([k, ""]);
  if ((cur.hold ?? "") !== (b.hold ?? "")) set.push(["hold", b.hold ?? ""]); // 拦下记录 (#2605): 重发或再转发的写不带它, 一起清掉
  if (!set.length) return null;
  return sql.exec<Bridge>(`UPDATE ctx_bridge SET ${set.map(([k]) => `${k} = ?`).join(", ")} WHERE gid = ? AND seq = ? RETURNING *`, ...set.map(([, v]) => v), b.gid, b.seq);
}

export const BRIDGE_PK_SQL = "SELECT * FROM ctx_bridge WHERE gid = ? AND seq = ?";

/** 登记行进库 (#2250, VPS 存不进或叠层不可用): 先按主键读库里那行再 writeBridge; 拉回的旧登记行库里多半已一样, 不再整行 upsert 重写各索引。db 是库里那行。 */
export function landBridge(sql: SqlStorage, b: Bridge): { cur: SqlStorageCursor<Bridge> | null; db: Bridge | undefined } {
  const db = sql.exec<Bridge>(BRIDGE_PK_SQL, b.gid, b.seq).toArray()[0];
  return { cur: writeBridge(sql, db, b), db };
}

// 3 天落定窗口的底 (#1972), 同下
const LONG_HOST = "https://ctx-bridge-long.aioa.internal/";
export function bridgeLongEdge(instance: string): LongEdge | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const url = LONG_HOST + encodeURIComponent(instance);
  return {
    get: async () => ((await c.match(url))?.json() ?? null) as Promise<LongSnap | null>,
    put: async (s) => void (await c.put(url, new Response(JSON.stringify(s), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }))),
    drop: async () => void (await c.delete(url)),
  };
}

// 边缘缓存实现: 同 bridge-last.ts, 按 Hub 实例分键; node 单测里没有 caches
const OPEN_HOST = "https://ctx-bridge-open.aioa.internal/";
export function bridgeOpenEdge(instance: string): OpenEdge | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const url = OPEN_HOST + encodeURIComponent(instance);
  return {
    get: async () => ((await c.match(url))?.json() ?? null) as Promise<OpenSnap | null>,
    put: async (s) => void (await c.put(url, new Response(JSON.stringify(s), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }))),
    drop: async () => void (await c.delete(url)),
  };
}
