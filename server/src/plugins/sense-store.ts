import type { SenseSpec } from "@hx-aioa/protocol";

/**
 * 手机感知 (#223) 的要求: 每个账号每个插件一份 (要盯的地点, 要不要气压, 上报调哪个动作)。
 * 表第一次用到才建; 读的时候按启用与权限过滤, 停用或撤权后手机下次同步就撤掉围栏。
 */
export class SenseStore {
  private ready = false;
  constructor(private readonly sql: SqlStorage) {}

  /** 建表 (#1751): Hub 的 init 里先调一次, 之后的懒调由 SchemaVer 跳过。 */
  init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec("CREATE TABLE IF NOT EXISTS plugin_sense (acct TEXT NOT NULL, plugin TEXT NOT NULL, spec TEXT NOT NULL, PRIMARY KEY (acct, plugin))");
  }

  put(acct: string, plugin: string, spec: SenseSpec | null): void {
    this.init();
    if (spec) this.sql.exec("INSERT INTO plugin_sense (acct, plugin, spec) VALUES (?, ?, ?) ON CONFLICT (acct, plugin) DO UPDATE SET spec = excluded.spec", acct, plugin, JSON.stringify(spec));
    else this.sql.exec("DELETE FROM plugin_sense WHERE acct = ? AND plugin = ?", acct, plugin);
  }

  list(acct: string): { plugin: string; spec: SenseSpec }[] {
    this.init();
    return this.sql.exec<{ plugin: string; spec: string }>("SELECT plugin, spec FROM plugin_sense WHERE acct = ?", acct).toArray().map((r) => ({ plugin: r.plugin, spec: JSON.parse(r.spec) as SenseSpec }));
  }

  /** 账号删了或插件清数据时。 */
  drop(acct: string, plugin?: string): void {
    this.init();
    if (plugin) this.sql.exec("DELETE FROM plugin_sense WHERE acct = ? AND plugin = ?", acct, plugin);
    else this.sql.exec("DELETE FROM plugin_sense WHERE acct = ?", acct);
  }
}
