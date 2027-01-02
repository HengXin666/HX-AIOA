import { SETTLED_KEEP_MS } from "./bridge-open";
import type { Bridge } from "./store";

// 各令牌最近一回合的内存表 (#1303): 桥接监控 (GET /ctx/bridges) 与人员池 (GET /ctx/agents, 派活) 每次要颁发人全部桥接令牌 (上百把) 的最近一回合,
// 改前每次一条 json_each 语句约 2 行 × 令牌数 (线上每次约 264 行); 改后读过的记住 (没有转发的记 null), 只有没记住的才读表。
// 写 ctx_bridge 的都在 CtxStore 里, 写完把落库后的行 (RETURNING) 交给 put 就地更新 (#21649 P5, 原来按 gid 作废, 忙的令牌每写一次下次人员池就重读);
// 清理整表作废。换实例 (休眠, 部署) 内存清空 (#1603): 记住的表存一份到边缘缓存 (Cache API, 不占 DO 行), 冷唤醒先装回来当底;
// 存下之后变过的行一定还开着或刚落定 (done 不早于变的时刻), 都在 bridge-open 的内存里, 底 + 内存里这把令牌的行取 seq 最大的就是现在的最近一回合。
// 底只在存下不到 VALID_MS 时用 (bridge-open 盖住的落定窗口), 过了或版本不对照旧读表; 写出 done 早于现在的落定行 (改旧行的标签) 只把那几把令牌移出底并重存 (#1741), 清理才整份删掉; 拉回叠层不碰它。
const LATEST_MANY_SQL = `SELECT (SELECT json_object('gid', gid, 'seq', seq, 'room', room, 'gateway', gateway, 'mid', mid, 'state', state, 'reason', reason, 'at', at, 'done', done, 'turn', turn, 'live', live, 'hold', hold) FROM ctx_bridge WHERE gid = j.value AND hold = '' ORDER BY seq DESC LIMIT 1) AS b FROM json_each(?) AS j`;
const SNAP_V = 1;
const MIN = 60_000;
export const VALID_MS = SETTLED_KEEP_MS - 2 * MIN;
// 热实例里多久把记住的表再存一次, 让下次冷唤醒的底不过期
const SAVE_MS = 10 * MIN;
// 写出的落定行 done 比现在早这么多就算改旧行 (正常落定 done = 现在)
const OLD_DONE_MS = MIN;

export type LastSnap = { v: number; at: number; rows: [string, Bridge | null][] };
export type LastEdge = { get(): Promise<LastSnap | null>; put(s: LastSnap): Promise<void>; drop(): Promise<void> };
/** 这把令牌此刻在内存里的行 (开着的与 since 之后落定的); 内存没盖住 since 返回 null。 */
export type RecentOf = (gid: string, since: number, now: number) => Bridge[] | null;

const SETTLED = new Set(["replied", "failed"]);
// 急停或预算拦下的行 (#2605, hold 非空) 没派出去, 不算最近一回合 (人员池, 桥接监控); 重发后 hold 清空才算
const newest = (rows: (Bridge | null | undefined)[]): Bridge | null => rows.reduce<Bridge | null>((a, r) => (r && !r.hold && (!a || r.seq >= a.seq) ? r : a), null);

export class BridgeLast {
  private readonly last = new Map<string, Readonly<Bridge> | null>();
  private edge: LastEdge | null = null;
  private seed: { at: number; rows: Map<string, Bridge | null> } | null = null;
  private savedAt = 0;
  private q: Promise<void> = Promise.resolve();

  constructor(
    private readonly sql: SqlStorage,
    private readonly recent: RecentOf = () => null,
    private readonly fresh: (gid: string) => Bridge[] = () => [], // 库里没有的登记行 (#1869), 冷读时并上
  ) {}

  /** 冷唤醒 (Hub 构造的 blockConcurrencyWhile 里) 装边缘那份当底; 没有, 过期或版本不对就不用。 */
  async warm(edge: LastEdge | null, now = Date.now()): Promise<void> {
    this.edge = edge;
    if (!edge || this.last.size) return;
    const s = await edge.get().catch(() => null);
    if (s?.v === SNAP_V && now - s.at < VALID_MS && !this.last.size) this.seed = { at: s.at, rows: new Map(s.rows) };
  }

  /** 写过这把令牌的转发行后调: 记住的作废; 不给 gid 全作废 (清理), 底与边缘那份一起丢。 */
  stale(gid?: string): void {
    if (gid !== undefined) return void this.last.delete(gid);
    this.last.clear();
    this.dropEdge();
  }

  /** 落库后的整行: 记住了这把令牌 (含记着 null) 才更新, seq 不小于记住的那行就换成它 (最近一回合按 seq 取最大)。 */
  put(rows: readonly Bridge[], now = Date.now()): void {
    for (const r of rows) {
      if (r.hold || !this.last.has(r.gid)) continue;
      const cur = this.last.get(r.gid);
      if (!cur || r.seq >= cur.seq) this.last.set(r.gid, Object.freeze({ ...r }));
    }
    const old = rows.filter((r) => SETTLED.has(r.state) && r.done < now - OLD_DONE_MS);
    if (old.length) this.refresh(old.map((r) => r.gid), now);
  }

  /** 改了旧的落定行 (#1741): 只把这几把令牌移出底 (下次单独读), 内存表 (已就地更新) 重存边缘; 内存是空的才整份删。 */
  private refresh(gids: readonly string[], now: number): void {
    for (const g of gids) this.seed?.rows.delete(g);
    if (!this.last.size) return this.dropEdge();
    this.save(now);
  }

  many(gids: readonly string[], now = Date.now()): Map<string, Bridge> {
    const miss = [...new Set(gids.filter((g) => !this.last.has(g)))];
    const seed = this.seed && now - this.seed.at < VALID_MS ? this.seed : null;
    const cold: string[] = [];
    for (const g of miss) {
      const mem = seed?.rows.has(g) ? this.recent(g, seed.at, now) : null;
      if (mem) this.last.set(g, freezeOrNull(newest([seed!.rows.get(g), ...mem])));
      else cold.push(g);
    }
    if (cold.length) {
      const got = this.read(cold);
      for (const g of cold) this.last.set(g, freezeOrNull(newest([got.get(g), ...this.fresh(g)])));
    }
    if (miss.length || now - this.savedAt > SAVE_MS) this.save(now);
    return new Map(gids.flatMap((g) => { const b = this.last.get(g); return b ? [[g, b as Bridge] as const] : []; }));
  }

  /** 边缘那份的写回与删除排成一队 (同 ev 尾巴快照 #1389)。 */
  idle(): Promise<void> {
    return this.q;
  }

  private save(now: number): void {
    const edge = this.edge;
    if (!edge || !this.last.size) return;
    this.savedAt = now;
    const s: LastSnap = { v: SNAP_V, at: now, rows: [...this.last].map(([g, b]) => [g, b ? { ...b } : null]) };
    this.q = this.q.then(() => edge.put(s)).catch(() => undefined);
  }

  private dropEdge(): void {
    this.seed = null;
    this.savedAt = 0;
    const edge = this.edge;
    if (edge) this.q = this.q.then(() => edge.drop()).catch(() => undefined);
  }

  /** 一条 json_each 语句, 不用 UNION (DO 限复合 SELECT 支数); 读行同逐个查, 失败退回逐个查 (#1199)。 */
  private read(gids: readonly string[]): Map<string, Bridge> {
    const one = (gid: string) => this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND hold = '' ORDER BY seq DESC LIMIT 1", gid).toArray()[0];
    try {
      const rows = this.sql.exec<{ b: string | null }>(LATEST_MANY_SQL, JSON.stringify(gids)).toArray();
      return new Map(rows.flatMap((r) => (r.b ? [JSON.parse(r.b) as Bridge] : [])).map((b) => [b.gid, b]));
    } catch (e) {
      console.warn(`ctx bridgeLatestMany 退回逐个查: ${e instanceof Error ? e.message : String(e)}`);
      return new Map(gids.flatMap((g) => { const b = one(g); return b ? [[g, b] as const] : []; }));
    }
  }
}

const freezeOrNull = (b: Bridge | null): Readonly<Bridge> | null => (b ? Object.freeze({ ...b }) : null);

// 边缘缓存实现: 同 store.ts tailEdge, 按 Hub 实例分键; node 单测里没有 caches
const LAST_HOST = "https://ctx-bridge-last.aioa.internal/";
export function bridgeLastEdge(instance: string): LastEdge | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const url = LAST_HOST + encodeURIComponent(instance);
  return {
    get: async () => ((await c.match(url))?.json() ?? null) as Promise<LastSnap | null>,
    put: async (s) => void (await c.put(url, new Response(JSON.stringify(s), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }))),
    drop: async () => void (await c.delete(url)),
  };
}
