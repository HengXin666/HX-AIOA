import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS } from "@hx-aioa/protocol";
import type { Bridge } from "./store";
export { BridgeHold } from "./bridge-hold";

// 开着的与刚落定的转发行常驻内存 (#21337 P6): 回调与盯梢每次改回合卡都要重算本群工作状态 (bridgeRoom), 原来每次按 ctx_bridge_open 读本群全部开着的行 (线上约 31 行/次);
// 写 ctx_bridge 的都在 CtxStore 里, 每处写完把落库后的行 (RETURNING) 交给这里, 读的地方 (工作状态, 排队, 坑位, 回调按 mid 找) 不再读表;
// 换实例 (休眠, 部署) 内存清空, 头一次读开着的 (ctx_bridge_gopen) 与近 KEEP 内落定的 (ctx_bridge_settled) 两句装满; 清理删行时整个作废。
const OPEN_STATES = new Set(["forwarded", "watching", "queued"]);
// 落定的留多久: 工作状态最多看 timeout + show 之前 (refreshWork 与 warm 的窗口), 多留一个 show 防时钟边界
export const SETTLED_KEEP_MS = CTX_BRIDGE_TIMEOUT_MS + 2 * CTX_WORK_SHOW_MS;
const OPEN_SQL = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE state IN ('forwarded', 'watching', 'queued')";
const SETTLED_SQL = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_settled WHERE state IN ('replied', 'failed') AND done > ?";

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
  // 整表没装时按令牌装过的开着的行 (#23965), 同整表一样靠 put 跟上写入; 整表装上或清理时丢掉
  private byGid = new Map<string, Map<string, Bridge>>();
  // 整表没装时按群装过的 (#1932): 冷唤醒算一个群的工作状态 (在线状态帧) 不再整表装 (全部群近 35 分钟落定的约 214 行, 开着的约 297 行), 同样靠 put 跟上写入
  // 装开着的行时叠层判成落定的 (#1932): 落定的那份按需才装 (ensureSettled), 装时按 load 原来的顺序接在库里落定的后面
  private overSettled: Bridge[] = [];
  private byRoom = new Map<string, { from: number; open: Map<string, Bridge>; settled: Map<string, Bridge> }>();

  // over: 库里读出的行叠上桥接叠层 (#1648, 库里 forwarded 实际已落定的); held: 叠层里叠好的整行 (落定的不在 ctx_bridge_settled 里, 按它补)
  constructor(
    private readonly sql: SqlStorage,
    private readonly over: (r: Bridge) => Bridge = (r) => r,
    private readonly held: () => Bridge[] = () => [],
    private readonly openRecent: () => Bridge[] | null = () => null,
    private readonly openRecentOf: (gid: string) => Bridge[] | null = () => null,
    private readonly roomRecent: (room: string) => Bridge[] | null = () => null,
  ) {}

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
    this.byGid.clear();
    this.byRoom.clear();
    const open = new Map<string, Bridge>();
    // 叠层用着时只读近一段开着的 (recent), 更早的叠层行按叠层补上; 近 KEEP 内落定的不在这里装 (#1932: 只问开着的 (在跑回合, 排队) 不再扫落定的)
    const rows = this.openRecent()?.concat(this.held()) ?? this.sql.exec<Bridge>(OPEN_SQL).toArray();
    this.overSettled = [];
    for (const r of rows.map(this.over)) {
      if (isOpen(r)) open.set(keyOf(r), { ...r });
      else this.overSettled.push({ ...r });
    }
    this.open = open;
    return open;
  }

  // 近 KEEP 内落定的 (工作状态, 按令牌最近回合要): 头一次要时读 ctx_bridge_settled, 接上装开着的行时叠层判成落定的, 再接装后写进来的 (put); 结果同改前 load 一次装好
  private ensureSettled(now: number): void {
    const open = this.load(now);
    if (this.from !== Infinity) return;
    this.from = now - SETTLED_KEEP_MS;
    const later = this.settled;
    this.settled = new Map(this.sql.exec<Bridge>(SETTLED_SQL, this.from).toArray().map((r) => [keyOf(r), { ...r }]));
    for (const r of this.overSettled) if (r.done > this.from && !open.has(keyOf(r))) this.settled.set(keyOf(r), r);
    for (const [k, r] of later) this.settled.set(k, r);
    this.overSettled = [];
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
    if (this.long) for (const r of rows) if (isOpen(r) || r.done <= this.long.from) this.long.rows.delete(keyOf(r)); else this.long.rows.set(keyOf(r), { ...r });
    if (!this.open) return;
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
  reset(): void {
    this.open = null;
    this.byGid.clear();
    this.byRoom.clear();
    this.long = null;
    this.settled.clear();
    this.overSettled = [];
    this.from = Infinity;
  }

  /** 内存里的这一行 (落库后的整行); 没装着或不在内存 (冷的旧行) 返回 undefined, 调用方当作不知道。 */
  row(gid: string, seq: number): Bridge | undefined {
    const k = keyOf({ gid, seq });
    return this.open?.get(k) ?? this.settled.get(k);
  }

  /** 这把令牌在内存里的行 (开着的与落定的, bridge-last 冷唤醒拿边缘那份当底时并上, #1603); 内存没盖住 since 之后的落定返回 null。 */
  ofGid(gid: string, since: number, now = Date.now()): Bridge[] | null {
    this.ensureSettled(now);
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
    if (!this.long || since < this.long.from) this.long = { from: since, rows: new Map(this.settledSql(since).map((r) => [keyOf(r), { ...r }])) };
    const long = this.long;
    if (since > long.from) {
      for (const [k, r] of long.rows) if (r.done <= since) long.rows.delete(k);
      long.from = since;
    }
    return [...long.rows.values()];
  }

  /** 工作状态的窗口 (bridgeRoom / bridgeRooms 同一套, 原 SQL 的条件): 开着的按 at 与盯梢动静筛, 加 min(at, done) 之后落定的, 按 at 排; 内存没覆盖到这么早的落定才回库里读。 */
  recent(at: number, done: number, now = Date.now()): Bridge[] {
    const opens = this.opens(now).filter((r) => r.at > at || r.done > done || ((r.state === "watching" || r.state === "forwarded") && r.done > at) || r.state === "queued");
    const settled = this.settledSince(Math.min(at, done), now) ?? this.settledSql(Math.min(at, done));
    return [...opens, ...settled.filter((r) => r.at > at || r.done > done)].sort((a, b) => a.at - b.at);
  }

  /** 同 recent(at, done) 里本群的 (#1932): 整表装着就筛; 没装着只读这个群近一段的行 (同 load 的两段: 开着的, 近 KEEP 内落定的, 叠层补上), 结果与顺序同整表装后筛这个群。 */
  recentRoom(room: string, at: number, done: number, now = Date.now()): Bridge[] {
    const since = Math.min(at, done);
    let m = this.open ? undefined : this.byRoom.get(room);
    if (!this.open && (!m || since < m.from)) {
      const rows = this.roomRecent(room);
      if (rows) {
        const from = now - SETTLED_KEEP_MS;
        m = { from, open: new Map(), settled: new Map() };
        // 顺序同 load: 库里落定的按 (done, 主键) (ctx_bridge_settled 的序), 再库里开着的按 (seq, gid) ((room, seq) 索引的序) 叠上, 再叠层的
        const pk = (a: Bridge, b: Bridge) => (a.gid < b.gid ? -1 : a.gid > b.gid ? 1 : a.seq - b.seq);
        const ordered = [...rows.filter((r) => !isOpen(r)).sort((a, b) => a.done - b.done || pk(a, b)), ...rows.filter(isOpen).sort((a, b) => a.seq - b.seq || (a.gid < b.gid ? -1 : a.gid > b.gid ? 1 : 0)), ...this.held().filter((r) => r.room === room)];
        for (const r of ordered.map(this.over)) if (isOpen(r)) m.open.set(keyOf(r), { ...r }); else if (r.done > from) m.settled.set(keyOf(r), { ...r });
        if (since >= from) this.byRoom.set(room, m);
        else m = undefined;
      }
    }
    if (!m) return this.recent(at, done, now).filter((r) => r.room === room);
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
const UPSERT = "INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (gid, seq) DO UPDATE SET room = excluded.room, gateway = excluded.gateway, mid = excluded.mid, state = excluded.state, reason = excluded.reason, at = excluded.at, done = excluded.done, turn = '', live = '' RETURNING *";

/** 写一行转发 (#1591): 知道库里现行 (cur) 就只 SET 变了的列 (turn, live 非空才清), SQLite 只重写碰到的索引; 不知道就整行 upsert; 落库结果同整行 upsert。一列没变返回 null, 不写库。 */
export function writeBridge(sql: SqlStorage, cur: Bridge | undefined, b: Bridge): SqlStorageCursor<Bridge> | null {
  if (!cur) return sql.exec<Bridge>(UPSERT, b.gid, b.seq, b.room, b.gateway, b.mid, b.state, b.reason, b.at, b.done);
  const set: [string, string | number][] = COLS.filter((k) => cur[k] !== b[k]).map((k) => [k, b[k]]);
  for (const k of ["turn", "live"] as const) if (cur[k]) set.push([k, ""]);
  if (!set.length) return null;
  return sql.exec<Bridge>(`UPDATE ctx_bridge SET ${set.map(([k]) => `${k} = ?`).join(", ")} WHERE gid = ? AND seq = ? RETURNING *`, ...set.map(([, v]) => v), b.gid, b.seq);
}
