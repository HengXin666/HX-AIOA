import type { Row } from "./store-row";

// 去重键查卡 (#1910): 回调里 pipeline.ingest 与回合卡各自按同一个键查 ev (线上约 3.4 句 / 次回调, 多半查无), 查过的在实例内记住 (含查无);
// 记的是库里那一行 (seq, body), 读时照旧盖上内存版; 经 EventStore 的 SQL 句柄看写: 插, 删, 改去重键或 seq 整个作废, 只改正文的作废记住的行 (查无照用)
const CAP = 512;
const EV_ROWS = /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|DELETE\s+FROM)\s+ev\b/i;
const EV_UPDATE = /^\s*UPDATE\s+ev\b/i;
const SET_PART = /\bSET\b([\s\S]*?)(?:\bWHERE\b|$)/i;
const KEY_COLS = /\b(?:dedupe|seq)\s*=/i;

export class DedupeMemo {
  private readonly rows = new Map<string, Row | null>();

  /** 包一层 SQL 句柄: 每条写 ev 的语句先按上面的规则作废, 其余原样转给 sql。 */
  wrap(sql: SqlStorage): SqlStorage {
    return new Proxy(sql, {
      get: (t, p) => {
        if (p === "exec") return (q: string, ...b: unknown[]) => (this.saw(q), t.exec(q, ...(b as SqlStorageValue[])));
        const v = Reflect.get(t, p, t) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    });
  }

  /** 记住的库里那一行; null 是查过没有, undefined 是没查过。 */
  get(key: string): Row | null | undefined {
    return this.rows.get(key);
  }

  set(key: string, row: Row | null): Row | null {
    if (this.rows.size >= CAP && !this.rows.has(key)) this.rows.delete(this.rows.keys().next().value!);
    this.rows.set(key, row);
    return row;
  }

  private saw(q: string): void {
    if (!this.rows.size) return;
    if (EV_ROWS.test(q)) return this.rows.clear();
    if (!EV_UPDATE.test(q)) return;
    if (KEY_COLS.test(SET_PART.exec(q)?.[1] ?? q)) return this.rows.clear();
    for (const [k, v] of this.rows) if (v) this.rows.delete(k);
  }
}
