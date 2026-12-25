import type { Bridge } from "./store";

// 各令牌最近一回合的内存表 (#1303): 桥接监控 (GET /ctx/bridges) 与人员池 (GET /ctx/agents, 派活) 每次要颁发人全部桥接令牌 (上百把) 的最近一回合,
// 改前每次一条 json_each 语句约 2 行 × 令牌数 (线上每次约 264 行); 改后读过的记住 (没有转发的记 null), 只有没记住的才读表。
// 写 ctx_bridge 的都在 CtxStore 里, 写完把落库后的行 (RETURNING) 交给 put 就地更新 (#21649 P5, 原来按 gid 作废, 忙的令牌每写一次下次人员池就重读);
// 清理整表作废; 换实例 (休眠, 部署) 内存清空, 头一次照旧读表。
const LATEST_MANY_SQL = `SELECT (SELECT json_object('gid', gid, 'seq', seq, 'room', room, 'gateway', gateway, 'mid', mid, 'state', state, 'reason', reason, 'at', at, 'done', done, 'turn', turn, 'live', live) FROM ctx_bridge WHERE gid = j.value ORDER BY seq DESC LIMIT 1) AS b FROM json_each(?) AS j`;

export class BridgeLast {
  private readonly last = new Map<string, Readonly<Bridge> | null>();

  constructor(private readonly sql: SqlStorage) {}

  /** 写过这把令牌的转发行后调: 记住的作废; 不给 gid 全作废。 */
  stale(gid?: string): void {
    if (gid === undefined) this.last.clear();
    else this.last.delete(gid);
  }

  /** 落库后的整行: 记住了这把令牌 (含记着 null) 才更新, seq 不小于记住的那行就换成它 (最近一回合按 seq 取最大)。 */
  put(rows: readonly Bridge[]): void {
    for (const r of rows) {
      if (!this.last.has(r.gid)) continue;
      const cur = this.last.get(r.gid);
      if (!cur || r.seq >= cur.seq) this.last.set(r.gid, Object.freeze({ ...r }));
    }
  }

  many(gids: readonly string[]): Map<string, Bridge> {
    const miss = [...new Set(gids.filter((g) => !this.last.has(g)))];
    if (miss.length) {
      const got = this.read(miss);
      for (const g of miss) this.last.set(g, got.has(g) ? Object.freeze(got.get(g)!) : null);
    }
    return new Map(gids.flatMap((g) => { const b = this.last.get(g); return b ? [[g, b as Bridge] as const] : []; }));
  }

  /** 一条 json_each 语句, 不用 UNION (DO 限复合 SELECT 支数); 读行同逐个查, 失败退回逐个查 (#1199)。 */
  private read(gids: readonly string[]): Map<string, Bridge> {
    const one = (gid: string) => this.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? ORDER BY seq DESC LIMIT 1", gid).toArray()[0];
    try {
      const rows = this.sql.exec<{ b: string | null }>(LATEST_MANY_SQL, JSON.stringify(gids)).toArray();
      return new Map(rows.flatMap((r) => (r.b ? [JSON.parse(r.b) as Bridge] : [])).map((b) => [b.gid, b]));
    } catch (e) {
      console.warn(`ctx bridgeLatestMany 退回逐个查: ${e instanceof Error ? e.message : String(e)}`);
      return new Map(gids.flatMap((g) => { const b = one(g); return b ? [[g, b] as const] : []; }));
    }
  }
}
