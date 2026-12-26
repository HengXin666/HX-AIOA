import { HXOA_PLUGIN } from "@hx-aioa/protocol";
import { pluginTable } from "../plugins/sdk/table";

const t = (name: string) => pluginTable(HXOA_PLUGIN, name);

// hxoa 插件自建表 (#1442): 与 ctx.table 同一个前缀, 按插件计量; #1442 前叫 hxoa_<name>
export const HT = {
  conn: t("conn"),
  connU: t("conn_u"),
  nomap: t("nomap"),
  mapping: t("mapping"),
  links: t("links"),
  linksTok: t("links_tok"),
  linksU: t("links_u"),
  connTok: t("conn_tok"),
  linkAll: t("link_all"),
  unrevoked: t("unrevoked"),
  session: t("session"),
  flag: t("flag"),
  card: t("card"),
  cardTok: t("card_tok"),
  cardOpen: t("card_open"),
  cardIssue: t("card_issue"),
  cardGrant: t("card_grant"),
  order: t("order"),
  push: t("push"),
  pushAudit: t("push_audit"),
  pushAuditConn: t("push_audit_conn"),
  pushAuditU: t("push_audit_u"),
  grantWs: t("grant_ws"),
  ovKey: t("ov_key"),
} as const;

const OLD_PREFIX = "hxoa_";
// 旧表上的索引: 改名后删掉, 由各自的建表按新名重建 (留着就是同一列两套索引, 每次写多算行)
const OLD_INDEX: Record<string, string[]> = {
  conn: ["hxoa_conn_u"],
  links: ["hxoa_links_tok", "hxoa_links_u"],
  card: ["hxoa_card_tok", "hxoa_card_issue", "hxoa_card_grant"],
  push_audit: ["hxoa_push_audit_conn", "hxoa_push_audit_u"],
};

// 表名写进语句 (不用 ? 绑定): 判表结果按语句记进 schema_ver (#1174), 迁完之后的唤醒不再读库
const cols = (sql: SqlStorage, table: string) => sql.exec<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`).toArray().map((r) => r.name);

/**
 * 旧名 hxoa_<name> 的存量一次迁过来 (#1442): 只改表结构 (ALTER TABLE RENAME, 不搬数据), 新表已在 (并发唤醒建过) 时按同名列补进去再删旧表。
 * 用 pragma_table_info 判旧表 (不扫 sqlite_master, #764; 结果记进 schema_ver, 迁完的唤醒不读库); 要在建表 (CREATE IF NOT EXISTS) 之前调。
 */
export function adoptLegacy(sql: SqlStorage, name: string): void {
  const old = OLD_PREFIX + name;
  const have = cols(sql, old);
  if (!have.length) return;
  for (const ix of OLD_INDEX[name] ?? []) sql.exec(`DROP INDEX IF EXISTS ${ix}`);
  const neu = pluginTable(HXOA_PLUGIN, name);
  const into = cols(sql, neu);
  if (!into.length) {
    sql.exec(`ALTER TABLE ${old} RENAME TO ${neu}`);
    return;
  }
  const both = have.filter((c) => into.includes(c)).join(", ");
  sql.exec(`INSERT OR IGNORE INTO ${neu} (${both}) SELECT ${both} FROM ${old}`);
  sql.exec(`DROP TABLE ${old}`);
}
