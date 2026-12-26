import { categoryOf } from "@hx-aioa/protocol";
import { columnsOf, hasTable } from "../schema";
import { CONF_T, FWD_T, MAIL_T, lit, rebuildFacetStmts, type MailD1 } from "./d1";

// 旧版 Hub 里的邮件表搬进 D1, 搬完删掉; Hub 上已没有 mail 表时只读一次 pragma, 一行不写
export type MigrateReport = { hubRead: number; mails: number; conf: number; fwd: number; d1Statements: number };

const OLD_TRIGGERS = ["mail_facet_mi", "mail_facet_md", "mail_facet_mu_dec", "mail_facet_mu_inc", "mail_facet_ei", "mail_facet_ed", "mail_facet_eu_dec", "mail_facet_eu_inc"];
// mail_conf / mail_fwd 搬完设置就先删了, 这里不再删第二次 (空跑的 DROP 也要读一遍表结构, #1449)
const OLD_TABLES = ["mail_facet", "mail"];
// 旧版自己的标记, 新库不要
const OLD_FLAGS = new Set(["relay_fixed", "facet_v"]);
// D1 单条语句上限 100 KB, 留余量; 值写成字面量, 不占绑定参数 (每条最多 100 个)
const MAX_STMT_BYTES = 90_000;
// 每次 batch 的语句数
const BATCH = 20;
// 迁移失败的时间记在 Hub ev_meta, 6 小时内不再重读旧表 (否则每封信都全表重搬)
export const FAIL_KEY = "mail_d1_migrate_fail";
const RETRY_MS = 6 * 3_600_000;
const enc = new TextEncoder();
// UTF-8 字节数: D1 按字节算上限, 中文一字 3 字节
const bytes = (s: string) => enc.encode(s).length;

type OldMail = { ev: string; ts: number; account: string; vendor: string; frm: string; subj: string | null; cat: string | null };

/** 多行 INSERT, 按字节切成几条。 */
export function inserts(head: string, tuples: string[]): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  const h = bytes(head);
  let size = h;
  for (const t of tuples) {
    const n = bytes(t) + 2;
    if (cur.length && size + n > MAX_STMT_BYTES) {
      out.push(`${head} ${cur.join(", ")}`);
      cur = [];
      size = h;
    }
    cur.push(t);
    size += n;
  }
  if (cur.length) out.push(`${head} ${cur.join(", ")}`);
  return out;
}

/** 有旧表就搬: 先搬设置与转发记录并删旧表, 再把旧信整表 (不联 ev, 已删的由每日对账清) 复制进 D1 并重算计数, 然后删 Hub 的触发器与旧表。重跑时旧表已删, 什么也不做; 失败记标记, 6 小时内不重试。 */
export async function migrateHubMail(sql: SqlStorage, d1: MailD1, now = Date.now()): Promise<MigrateReport | null> {
  const cols = columnsOf(sql, "mail");
  if (!cols.size || !d1.db) return null;
  const meta = hasTable(sql, "ev_meta");
  const failed = meta ? (sql.exec<{ v: number }>("SELECT v FROM ev_meta WHERE k = ?", FAIL_KEY).toArray()[0]?.v ?? 0) : 0;
  if (now - failed < RETRY_MS) return null;
  try {
    const conf = columnsOf(sql, "mail_conf").size ? sql.exec<{ k: string; v: string }>("SELECT k, v FROM mail_conf").toArray().filter((r) => !OLD_FLAGS.has(r.k)) : [];
    const fwd = columnsOf(sql, "mail_fwd").size ? sql.exec<{ dedupe: string; ts: number }>("SELECT dedupe, ts FROM mail_fwd").toArray() : [];
    const side = [
      ...inserts(`INSERT INTO ${CONF_T} (k, v) VALUES`, conf.map((r) => `(${lit(r.k)}, ${lit(r.v)})`)).map((q) => `${q} ON CONFLICT (k) DO UPDATE SET v = excluded.v`),
      ...inserts(`INSERT INTO ${FWD_T} (dedupe, ts) VALUES`, fwd.map((r) => `(${lit(r.dedupe)}, ${lit(r.ts)})`)).map((q) => `${q} ON CONFLICT (dedupe) DO UPDATE SET ts = excluded.ts`),
    ].map((q) => ({ sql: q, args: [] }));
    for (let i = 0; i < side.length; i += BATCH) await d1.run(side.slice(i, i + BATCH));
    // 设置与转发记录已在 D1, 信搬失败也不留旧表
    sql.exec("DROP TABLE IF EXISTS mail_conf");
    sql.exec("DROP TABLE IF EXISTS mail_fwd");
    const subj = cols.has("subj") ? "subj" : "NULL AS subj";
    const cat = cols.has("cat") ? "cat" : "NULL AS cat";
    const mails = sql.exec<OldMail>(`SELECT ev, ts, account, vendor, frm, ${subj}, ${cat} FROM mail`).toArray();
    const tuple = (m: OldMail) => `(${[m.ev, m.ts, m.account, m.vendor, m.frm, (m.subj ?? "").toLowerCase(), m.cat ?? categoryOf(m.frm)].map(lit).join(", ")})`;
    const upd = "ON CONFLICT (ev) DO UPDATE SET ts = excluded.ts, account = excluded.account, vendor = excluded.vendor, frm = excluded.frm, subj = excluded.subj, cat = excluded.cat";
    const body = [...inserts(`INSERT INTO ${MAIL_T} (ev, ts, account, vendor, frm, subj, cat) VALUES`, mails.map(tuple)).map((q) => ({ sql: `${q} ${upd}`, args: [] })), ...rebuildFacetStmts()];
    for (let i = 0; i < body.length; i += BATCH) await d1.run(body.slice(i, i + BATCH));
    // 中途出错就不删旧表, 6 小时后整份重搬 (按主键 upsert 与重算计数都可重跑)
    for (const t of OLD_TRIGGERS) sql.exec(`DROP TRIGGER IF EXISTS ${t}`);
    for (const t of OLD_TABLES) sql.exec(`DROP TABLE IF EXISTS ${t}`);
    if (failed) sql.exec("DELETE FROM ev_meta WHERE k = ?", FAIL_KEY);
    return { hubRead: 1 + mails.length + conf.length + fwd.length, mails: mails.length, conf: conf.length, fwd: fwd.length, d1Statements: side.length + body.length };
  } catch (e) {
    if (meta) sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", FAIL_KEY, now);
    throw e;
  }
}
