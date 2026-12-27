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
// 工作状态窗口里开着的 (recent / recentRoom 同一条)
const recentOpen = (r: Bridge, at: number, done: number) => r.at > at || r.done > done || ((r.state === "watching" || r.state === "forwarded") && r.done > at) || r.state === "queued";

export class BridgeOpen {
  private open: Map<string, Bridge> | null = null;
  private settled = new Map<string, Bridge>();
  // 内存里落定的行覆盖到哪个时刻之后 (更早落定的不在内存, 问到就回库里读)
  private from = Infinity;
  // 回执观测的长窗口 (#1541, 3 天内落定的): 头一次读一遍, 之后靠 put 跟上写入, 不再每次整窗读; 清理删行时一起作废
  private long: { from: number; rows: Map<string, Bridge> } | null = null;
  // 整表没装时按令牌装过的开着的行 (#23965), 同整表一样靠 put 跟上写入; 整表装上或清理时丢掉
  private byGid = new Map<string, Map<string, Bridge>>();

  // over: 库里读出的行叠上桥接叠层 (#1648, 库里 forwarded 实际已落定的); held: 叠层里叠好的整行 (落定的不在 ctx_bridge_settled 里, 按它补)
  constructor(
    private readonly sql: SqlStorage,
    private readonly over: (r: Bridge) => Bridge = (r) => r,
    private readonly held: () => Bridge[] = () => [],
    private readonly openRecent: () => Bridge[] | null = () => null,
    private readonly openRecentOf: (gid: string) => Bridge[] | null = () => null,
    private readonly sliceOf: (by: "room" | "gid", key: string) => Bridge[] | null = () => null,
  ) {}

  /**
   * 整表没装时只装一个群或一把令牌 (#1921): 读这个群 / 这把令牌近 OPEN_WINDOW 的行 (bridge-vps sliceRows) 加叠层里它的行, 同 load() 的分法分成开着的与 from 之后落定的;
   * 不写进内存表 (整表装上前 put 不维护它, 每次现读)。没有叠层返回 null, 调用方照改前整表装。
   */
  private slice(by: "room" | "gid", key: string, now: number, since = Infinity): { open: Bridge[]; settled: Bridge[]; from: number } | null {
    const db = this.sliceOf(by, key);
    if (!db) return null;
    // 落定的取 from 之后的 (同 load); 要得比 from 更早时取 since 之后的 (同 settledSql 回库读)
    const from = Math.min(now - SETTLED_KEEP_MS, since);
    const mine = (r: Bridge) => (by === "room" ? r.room : r.gid) === key;
    // 同 load(): 先放库里落定的 (SETTLED_SQL 那几行, 按 done 排), 再放开着的那段 (叠上叠层) 与叠层里的行, 后放的盖前放的
    const settled = new Map(db.filter((r) => !isOpen(r) && r.done > from).sort((a, b) => a.done - b.done).map((r) => [keyOf(r), { ...r }]));
    const open = new Map<string, Bridge>();
    for (const r of db.filter(isOpen).concat(this.held().filter(mine)).map(this.over)) {
      if (isOpen(r)) open.set(keyOf(r), { ...r });
      else if (r.done > from) settled.set(keyOf(r), { ...r });
    }
    return { open: [...open.values()].sort(byAtSeq), settled: [...settled.values()], from };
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
    this.byGid.clear();
    const open = new Map<string, Bridge>();
    this.from = now - SETTLED_KEEP_MS;
    this.settled = new Map(this.sql.exec<Bridge>(SETTLED_SQL, this.from).toArray().map((r) => [keyOf(r), { ...r }]));
    // 叠层用着时只读近一段开着的 (recent), 更早的叠层行按叠层补上
    const rows = this.openRecent()?.concat(this.held()) ?? this.sql.exec<Bridge>(OPEN_SQL).toArray();
    for (const r of rows.map(this.over)) {
      if (isOpen(r)) open.set(keyOf(r), { ...r });
      else if (r.done > this.from) this.settled.set(keyOf(r), { ...r });
    }
    this.open = open;
    return open;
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
    this.long = null;
    this.settled.clear();
    this.from = Infinity;
  }

  /** 内存里的这一行 (落库后的整行); 没装着或不在内存 (冷的旧行) 返回 undefined, 调用方当作不知道。 */
  row(gid: string, seq: number): Bridge | undefined {
    const k = keyOf({ gid, seq });
    return this.open?.get(k) ?? this.settled.get(k);
  }

  /** 这把令牌在内存里的行 (开着的与落定的, bridge-last 冷唤醒拿边缘那份当底时并上, #1603); 内存没盖住 since 之后的落定返回 null。 */
  ofGid(gid: string, since: number, now = Date.now()): Bridge[] | null {
    const part = this.open ? null : this.slice("gid", gid, now);
    if (part) return since < part.from ? null : [...part.open, ...part.settled];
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
    this.load(now);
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
    const opens = this.opens(now).filter((r) => recentOpen(r, at, done));
    const settled = this.settledSince(Math.min(at, done), now) ?? this.settledSql(Math.min(at, done));
    return [...opens, ...settled.filter((r) => r.at > at || r.done > done)].sort((a, b) => a.at - b.at);
  }

  /** 同 recent 再按群筛 (#1921): 整表装着就筛内存; 没装时只读这个群 (按 (room, seq) 近 OPEN_WINDOW), 不为一个群的工作状态整表装。 */
  recentRoom(room: string, at: number, done: number, now = Date.now()): Bridge[] {
    const since = Math.min(at, done);
    const part = this.open ? null : this.slice("room", room, now, since);
    if (!part) return this.recent(at, done, now).filter((r) => r.room === room);
    return [...part.open.filter((r) => recentOpen(r, at, done)), ...part.settled.filter((r) => r.done > since && (r.at > at || r.done > done))].sort((a, b) => a.at - b.at);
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
