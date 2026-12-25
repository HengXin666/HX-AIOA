import type { MarketSource } from "@hx-aioa/protocol";

export const IDX = "idx:";
type SrcRow = { id: string; body: string };
type CacheRow = { v: string; at: number };
// 缓存行数上限: 超了删最早的一批, 免得旧版本的介绍和提示词一直占库
const MAX_ROWS = 300;
const PRUNE = 50;

/** 管理员加的市场源 (官方源不落库) 和市场内容缓存 (索引按源, 文件按版本)。 */
export class MarketStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_source (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS market_cache (k TEXT PRIMARY KEY, v TEXT NOT NULL, at INTEGER NOT NULL)");
  }

  sources(): MarketSource[] {
    return this.sql.exec<SrcRow>("SELECT id, body FROM plugin_source").toArray().map((r) => JSON.parse(r.body) as MarketSource).sort((a, b) => a.added - b.added);
  }

  putSource(s: MarketSource): void {
    this.sql.exec("INSERT INTO plugin_source (id, body) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body", s.id, JSON.stringify({ id: s.id, name: s.name, url: s.url, link: s.link, added: s.added, ...(s.private ? { private: true } : {}) }));
  }

  dropSource(id: string): boolean {
    const n = this.sql.exec("DELETE FROM plugin_source WHERE id = ?", id).rowsWritten;
    this.sql.exec("DELETE FROM market_cache WHERE k = ? OR k LIKE ?", IDX + id, `f:${id}:%`);
    return n > 0;
  }

  dropPlugin(src: string, id: string): void {
    this.sql.exec("DELETE FROM market_cache WHERE k LIKE ?", `f:${src}:${id}@%`);
  }

  dropFiles(): void {
    this.sql.exec("DELETE FROM market_cache WHERE k LIKE 'f:%'");
  }

  get(k: string): CacheRow | null {
    return this.sql.exec<CacheRow>("SELECT v, at FROM market_cache WHERE k = ?", k).toArray()[0] ?? null;
  }

  put(k: string, v: string, at: number): void {
    this.sql.exec("INSERT INTO market_cache (k, v, at) VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = excluded.at", k, v, at);
    // 索引行每源一行, 不裁也不会涨, 写它时不数表 (#1388: 原来 cron 每重拉一个源就 COUNT 全表一次)
    if (k.startsWith(IDX)) return;
    const n = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM market_cache").one().n;
    // 索引行不裁 (每源一行), 只裁文件缓存
    if (n > MAX_ROWS) this.sql.exec("DELETE FROM market_cache WHERE k IN (SELECT k FROM market_cache WHERE k NOT LIKE ? ORDER BY at LIMIT ?)", `${IDX}%`, PRUNE);
  }
}
