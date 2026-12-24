import type { PluginTrust, PluginTrustLog, SourceTrust } from "@hx-aioa/protocol";

// 审计只留最近这么多行
const MAX_LOG = 200;

/** seen: 已经处理过 (放行或拦下并通知) 的市场版本, 同一版本不再处理; fail: 某版本连续失败的次数。 */
export type TrustRow = PluginTrust & { seen?: string; fail?: { v: string; n: number } };
type Body = { body: string };

/** 始终信任 (#202): 每插件一行, 外加审计; 信任表小, 唤醒后第一次用到时整表读进内存。 */
export class TrustStore {
  private rows: Map<string, TrustRow> | null = null;
  private srcs: Map<string, SourceTrust> | null = null;

  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_trust (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
    // 整源信任 (#203): 每个私有源一行
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_trust_source (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_trust_log (at INTEGER NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL)");
  }

  private all(): Map<string, TrustRow> {
    this.rows ??= new Map(this.sql.exec<Body>("SELECT body FROM plugin_trust").toArray().map((r) => JSON.parse(r.body) as TrustRow).map((t) => [t.id, t]));
    return this.rows;
  }

  list(): TrustRow[] {
    return [...this.all().values()];
  }

  get(id: string): TrustRow | undefined {
    return this.all().get(id);
  }

  put(t: TrustRow): void {
    this.sql.exec("INSERT INTO plugin_trust (id, body) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body", t.id, JSON.stringify(t));
    this.all().set(t.id, t);
  }

  drop(id: string): boolean {
    if (!this.all().delete(id)) return false;
    this.sql.exec("DELETE FROM plugin_trust WHERE id = ?", id);
    return true;
  }

  private allSources(): Map<string, SourceTrust> {
    this.srcs ??= new Map(this.sql.exec<{ id: string; body: string }>("SELECT id, body FROM plugin_trust_source").toArray().map((r) => [r.id, JSON.parse(r.body) as SourceTrust]));
    return this.srcs;
  }

  sources(): Map<string, SourceTrust> {
    return this.allSources();
  }

  source(id: string): SourceTrust | undefined {
    return this.allSources().get(id);
  }

  putSource(id: string, t: SourceTrust): void {
    this.sql.exec("INSERT INTO plugin_trust_source (id, body) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body", id, JSON.stringify(t));
    this.allSources().set(id, t);
  }

  /** 关掉整源信任: 连同由它带上的插件信任一起删 (单独打开过的保留)。 */
  dropSource(id: string): boolean {
    const had = this.allSources().delete(id);
    if (had) this.sql.exec("DELETE FROM plugin_trust_source WHERE id = ?", id);
    for (const t of this.list()) if (t.via === id) this.drop(t.id);
    return had;
  }

  log(e: PluginTrustLog): void {
    this.sql.exec("INSERT INTO plugin_trust_log (at, id, body) VALUES (?, ?, ?)", e.at, e.id, JSON.stringify(e));
    this.sql.exec("DELETE FROM plugin_trust_log WHERE rowid IN (SELECT rowid FROM plugin_trust_log ORDER BY at DESC LIMIT -1 OFFSET ?)", MAX_LOG);
  }

  /** 最近的审计, 新的在前; 给 id 只看这个插件。 */
  logs(id?: string, limit = 20): PluginTrustLog[] {
    const rows = id ? this.sql.exec<Body>("SELECT body FROM plugin_trust_log WHERE id = ? ORDER BY at DESC LIMIT ?", id, limit) : this.sql.exec<Body>("SELECT body FROM plugin_trust_log ORDER BY at DESC LIMIT ?", limit);
    return rows.toArray().map((r) => JSON.parse(r.body) as PluginTrustLog);
  }
}

/** 下发给客户端的部分: 内部的 seen / fail 不给。 */
export function trustView(t: TrustRow): PluginTrust {
  return { id: t.id, by: t.by, at: t.at, ...(t.major ? { major: true as const } : {}), ...(t.via ? { via: t.via } : {}) };
}
