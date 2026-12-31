import type { PluginAllow, PluginManifest } from "@hx-aioa/protocol";
import { stable } from "../schema-ver";

// 放行时的快照: 清单与提示词模板都存下, 安装与更新只用快照, 不再看市场当前版本
export const PLUGIN_FLAG_DDL = "CREATE TABLE IF NOT EXISTS plugin_flag (k TEXT PRIMARY KEY, v TEXT NOT NULL)";

// readme: 只有开发插件存介绍原文 (它不在市场里); themeFiles / themeAssets: 主题文件原文与主题图片 sha256 (S1, 放行时从索引取)
export type AllowRow = { meta: PluginAllow; manifest: PluginManifest; prompt: string; readme?: string; themeFiles?: Record<string, unknown>; themeAssets?: Record<string, string> };
type Body = { body: string };
const SEEDED = "seeded";
type Enable = { uid: string; id: string };
type Choice = { uid: string; point: string; plugin: string };

/** 白名单, 账号启用, 单选扩展点的账号选择: 三张小表, 只由本类经 Hub 的 SQL 写; 整表读走稳定结果 (#1416), 唤醒不再读库, 写了才重读。 */
export class AllowStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_allow (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_enable (uid TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (uid, id))");
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_choice (uid TEXT NOT NULL, point TEXT NOT NULL, plugin TEXT NOT NULL, PRIMARY KEY (uid, point))");
    sql.exec(PLUGIN_FLAG_DDL);
    // 账号自己表过态 (启用或停用) 的插件: 默认启用只给没表过态的账号补上, 不在启动时读
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_pick (uid TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (uid, id))");
  }

  /** 升级迁移是否做过; 白名单后来被清空也不再重做。 */
  seeded(): boolean {
    return this.flag(SEEDED);
  }

  markSeeded(): void {
    this.setFlag(SEEDED);
  }

  /** 一次性迁移的标记: 做过就不再做, 哪怕之后被撤销。 */
  flag(k: string): boolean {
    return stable(this.sql, "plugin_flag", "SELECT v FROM plugin_flag WHERE k = ?", k).length > 0;
  }

  setFlag(k: string): void {
    this.sql.exec("INSERT INTO plugin_flag (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, "1");
  }

  clearFlag(k: string): void {
    this.sql.exec("DELETE FROM plugin_flag WHERE k = ?", k);
  }

  allows(): AllowRow[] {
    return stable<Body>(this.sql, "plugin_allow", "SELECT body FROM plugin_allow").map((r) => JSON.parse(r.body) as AllowRow);
  }

  enables(): Enable[] {
    return stable<Enable>(this.sql, "plugin_enable", "SELECT uid, id FROM plugin_enable");
  }

  choices(): Choice[] {
    return stable<Choice>(this.sql, "plugin_choice", "SELECT uid, point, plugin FROM plugin_choice");
  }

  putAllow(row: AllowRow): void {
    this.sql.exec("INSERT INTO plugin_allow (id, body) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body", row.meta.id, JSON.stringify(row));
  }

  /** 撤销放行: 连同所有账号的启用与选择一起删。 */
  dropAllow(id: string): void {
    this.sql.exec("DELETE FROM plugin_allow WHERE id = ?", id);
    this.sql.exec("DELETE FROM plugin_enable WHERE id = ?", id);
    this.sql.exec("DELETE FROM plugin_choice WHERE plugin = ?", id);
    this.sql.exec("DELETE FROM plugin_pick WHERE id = ?", id);
  }

  /** 账号自己点了启用或停用: 记下表过态, 之后默认启用不再替它开。 */
  pick(uid: string, id: string): void {
    this.sql.exec("INSERT OR IGNORE INTO plugin_pick (uid, id) VALUES (?, ?)", uid, id);
  }

  /** 对这个插件表过态的账号。 */
  pickedOf(id: string): Set<string> {
    return new Set(this.sql.exec<{ uid: string }>("SELECT uid FROM plugin_pick WHERE id = ?", id).toArray().map((r) => r.uid));
  }

  setEnabled(uid: string, id: string, on: boolean, now = Date.now()): void {
    if (on) this.sql.exec("INSERT OR IGNORE INTO plugin_enable (uid, id, at) VALUES (?, ?, ?)", uid, id, now);
    else {
      this.sql.exec("DELETE FROM plugin_enable WHERE uid = ? AND id = ?", uid, id);
      this.sql.exec("DELETE FROM plugin_choice WHERE uid = ? AND plugin = ?", uid, id);
    }
  }

  /** 账号删了 (#200): 它的启用与改选全删。 */
  dropAccount(uid: string): void {
    this.sql.exec("DELETE FROM plugin_enable WHERE uid = ?", uid);
    this.sql.exec("DELETE FROM plugin_choice WHERE uid = ?", uid);
    this.sql.exec("DELETE FROM plugin_pick WHERE uid = ?", uid);
  }

  setChoice(uid: string, point: string, plugin: string | null): void {
    if (plugin) this.sql.exec("INSERT INTO plugin_choice (uid, point, plugin) VALUES (?, ?, ?) ON CONFLICT (uid, point) DO UPDATE SET plugin = excluded.plugin", uid, point, plugin);
    else this.sql.exec("DELETE FROM plugin_choice WHERE uid = ? AND point = ?", uid, point);
  }
}
