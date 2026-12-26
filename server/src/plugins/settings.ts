import type { Contribution, FieldType, PluginSettingItem } from "@hx-aioa/protocol";

const MAX_VALUE = 4_000;
const typeOf = (v: unknown): FieldType => (Array.isArray(v) ? "array" : (typeof v as FieldType));

/**
 * 插件设置 (settings 扩展点, layered): 清单给默认值, 账号写的值覆盖。
 * 一行一个值, 只在改设置时写; 表第一次用到才建, 没人用设置的部署零开销。
 */
export class PluginSettings {
  private ready = false;
  // 读多写少 (服务端插件每次处理都可能读): 按 账号|插件 缓存, 写和清除时失效
  private readonly cache = new Map<string, Map<string, unknown>>();
  constructor(private readonly sql: SqlStorage) {}

  /** 建表 (#1751): Hub 的 init 里先调一次, 之后的懒调由 SchemaVer 跳过。 */
  init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec("CREATE TABLE IF NOT EXISTS plugin_setting (acct TEXT NOT NULL, plugin TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (acct, plugin, k))");
  }

  private raw(acct: string, plugin: string): Map<string, unknown> {
    const key = `${acct}|${plugin}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    this.init();
    const rows = this.sql.exec<{ k: string; v: string }>("SELECT k, v FROM plugin_setting WHERE acct = ? AND plugin = ?", acct, plugin).toArray();
    const m = new Map(rows.map((r) => [r.k, JSON.parse(r.v) as unknown]));
    this.cache.set(key, m);
    return m;
  }

  /** 合并后的设置项; decl 是这个插件在 settings 扩展点上的贡献。 */
  items(acct: string, plugin: string, decl: Contribution[]): PluginSettingItem[] {
    if (!decl.length) return [];
    const mine = this.raw(acct, plugin);
    return decl.map((c) => ({ id: c.id, title: c.title ?? c.id, type: c.type ?? "string", ...(c.default !== undefined ? { default: c.default } : {}), value: mine.has(c.id) ? mine.get(c.id) : (c.default ?? null) }));
  }

  /** 只收声明过的键, 类型要对; null 回到默认。返回错误或 null。 */
  put(acct: string, plugin: string, decl: Contribution[], values: Record<string, unknown>): string | null {
    const byId = new Map(decl.map((c) => [c.id, c]));
    for (const [k, v] of Object.entries(values)) {
      const c = byId.get(k);
      if (!c) return `没有设置项 ${k}`;
      if (v !== null && typeOf(v) !== (c.type ?? "string")) return `${k} 要是 ${c.type ?? "string"}`;
      if (JSON.stringify(v).length > MAX_VALUE) return `${k} 太长`;
    }
    this.init();
    this.cache.delete(`${acct}|${plugin}`);
    for (const [k, v] of Object.entries(values)) {
      if (v === null) this.sql.exec("DELETE FROM plugin_setting WHERE acct = ? AND plugin = ? AND k = ?", acct, plugin, k);
      else this.sql.exec("INSERT INTO plugin_setting (acct, plugin, k, v) VALUES (?, ?, ?, ?) ON CONFLICT (acct, plugin, k) DO UPDATE SET v = excluded.v", acct, plugin, k, JSON.stringify(v));
    }
    return null;
  }

  /** 停用带 ?purge=1 时一起清。 */
  purge(acct: string, plugin: string): number {
    this.init();
    this.cache.delete(`${acct}|${plugin}`);
    return this.sql.exec("DELETE FROM plugin_setting WHERE acct = ? AND plugin = ?", acct, plugin).rowsWritten;
  }

  /** 账号删了 (#200): 它在所有插件下的设置都删。 */
  dropAccount(acct: string): number {
    this.init();
    for (const k of [...this.cache.keys()]) if (k.startsWith(`${acct}|`)) this.cache.delete(k);
    return this.sql.exec("DELETE FROM plugin_setting WHERE acct = ?", acct).rowsWritten;
  }
}
