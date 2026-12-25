import { categoryOf, isRelayAddress, MAIL_ACCOUNT_UNKNOWN, MAIL_CHANNEL, type MailFacet, type MailFacets } from "@hx-aioa/protocol";
import { ensureColumns, stable } from "../schema";

type IdRow = { ev: string };
type FacetRow = { col: FacetCol; k: string; n: number; m: number; f: string };
export type MailRow = { ev: string; ts: number; account: string; vendor: string; frm: string; subj: string; cat: string };
export type MailQuery = { vendor?: string; account?: string; category?: string; before?: number; q?: string; limit: number };
type FacetCol = "vendor" | "account" | "cat";

const FWD_KEEP_MS = 30 * 86_400_000;
const LIKE_ESCAPE = "\\";
const likeOf = (q: string) => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => LIKE_ESCAPE + c)}%`;

// 只有消息还在 (没被删 / 清空) 的信才算数; ev.id 唯一索引, 联表很便宜
const ALIVE = "JOIN ev e ON e.id = m.ev AND e.gone IS NULL";
const KEY_RELAY_FIXED = "relay_fixed";

// 筛选计数 (厂商 / 账号 / 分类) 增量维护: 触发器随写入同一语句改计数, 读时只读计数行; 改触发器或表就升版本, 唤醒时重建并回填
const FACET_VER = 1;
const KEY_FACET_VER = "facet_v";
const FACET_COLS: readonly FacetCol[] = ["vendor", "account", "cat"];
// 计数口径: 消息还在且在邮件群; 邮件行只挂邮件群的事件, 与 ALIVE 等价, 多这一条是为了 ev 触发器能按群过滤, 普通聊天写入不多读
const FACET_ALIVE = `JOIN ev ee ON ee.id = mm.ev AND ee.gone IS NULL AND ee.grp = '${MAIL_CHANNEL}'`;
const OLD = "OLD";
const NEW = "NEW";
type Ref = typeof OLD | typeof NEW;
const evAlive = (ref: string) => `EXISTS (SELECT 1 FROM ev WHERE id = ${ref} AND gone IS NULL AND grp = '${MAIL_CHANNEL}')`;
const rowAlive = (r: Ref) => `${r}.gone IS NULL AND ${r}.grp IS '${MAIL_CHANNEL}'`;
const MAIL_CHANGED = ["ts", "account", "vendor", "frm", "cat", "ev"].map((c) => `OLD.${c} IS NOT NEW.${c}`).join(" OR ");
// 一封信的 (k, ts, frm): 邮件触发器直接取 OLD / NEW, ev 触发器按事件 id 查邮件行
type Src = (col: FacetCol) => string;
const ofRow = (r: Ref): Src => (col) => `SELECT ${r}.${col} AS k, ${r}.ts AS ts, ${r}.frm AS frm`;
const ofEv = (id: string): Src => (col) => `SELECT ${col} AS k, ts, frm FROM mail WHERE ev = ${id}`;

const incSql = (col: FacetCol, src: Src) =>
  `INSERT INTO mail_facet (col, k, n, m, f) SELECT '${col}', k, 1, ts, frm FROM (${src(col)}) WHERE k IS NOT NULL ON CONFLICT (col, k) DO UPDATE SET n = n + 1, m = max(m, excluded.m), f = CASE WHEN excluded.m >= m THEN excluded.f ELSE f END;`;
// 删掉的是这一格最新的信时才回查下一封 (走 (col, ts) 索引倒序取 1 条); 计数若已错位查不到, OR IGNORE 跳过, 不让写信报错
const decSql = (col: FacetCol, src: Src) => [
  `DELETE FROM mail_facet WHERE col = '${col}' AND n <= 1 AND k IN (SELECT k FROM (${src(col)}));`,
  `UPDATE mail_facet SET n = n - 1 FROM (${src(col)}) x WHERE mail_facet.col = '${col}' AND mail_facet.k = x.k AND x.ts < mail_facet.m;`,
  `UPDATE OR IGNORE mail_facet SET n = n - 1, (m, f) = (SELECT mm.ts, mm.frm FROM mail mm ${FACET_ALIVE} WHERE mm.${col} = x.k ORDER BY mm.ts DESC LIMIT 1) FROM (${src(col)}) x WHERE mail_facet.col = '${col}' AND mail_facet.k = x.k AND x.ts >= mail_facet.m;`,
].join("\n");
const allCols = (op: typeof incSql, src: Src) => FACET_COLS.map((c) => op(c, src)).join("\n");

// [名字, 时机, 条件, 动作]; AFTER 触发器里旧状态已不在表里, 回查自然排除了刚删 / 刚改的那封
const FACET_TRIGGERS: readonly (readonly [string, string, string, string])[] = [
  ["mail_facet_mi", "AFTER INSERT ON mail", evAlive(`${NEW}.ev`), allCols(incSql, ofRow(NEW))],
  ["mail_facet_md", "AFTER DELETE ON mail", evAlive(`${OLD}.ev`), allCols(decSql, ofRow(OLD))],
  ["mail_facet_mu_dec", "AFTER UPDATE ON mail", `(${MAIL_CHANGED}) AND ${evAlive(`${OLD}.ev`)}`, allCols(decSql, ofRow(OLD))],
  ["mail_facet_mu_inc", "AFTER UPDATE ON mail", `(${MAIL_CHANGED}) AND ${evAlive(`${NEW}.ev`)}`, allCols(incSql, ofRow(NEW))],
  ["mail_facet_ei", "AFTER INSERT ON ev", rowAlive(NEW), allCols(incSql, ofEv(`${NEW}.id`))],
  ["mail_facet_ed", "AFTER DELETE ON ev", rowAlive(OLD), allCols(decSql, ofEv(`${OLD}.id`))],
  ["mail_facet_eu_dec", "AFTER UPDATE OF gone, grp ON ev", `${rowAlive(OLD)} AND NOT (${rowAlive(NEW)})`, allCols(decSql, ofEv(`${OLD}.id`))],
  ["mail_facet_eu_inc", "AFTER UPDATE OF gone, grp ON ev", `NOT (${rowAlive(OLD)}) AND ${rowAlive(NEW)}`, allCols(incSql, ofEv(`${NEW}.id`))],
];

/** 邮件索引: 一封信一行, 厂商 / 账号 / 时间都有索引, 筛选不扫 JSON。 */
export class MailStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS mail (
      ev TEXT PRIMARY KEY,
      ts INTEGER NOT NULL,
      account TEXT NOT NULL,
      vendor TEXT NOT NULL,
      frm TEXT NOT NULL
    )`);
    // 后加的列: 主题 (小写, 只用于关键词搜索), 分类 (加列时按发件人补上旧信)
    if (ensureColumns(sql, "mail", [["subj", "TEXT"], ["cat", "TEXT"]]).has("cat")) {
      for (const r of sql.exec<{ ev: string; frm: string }>("SELECT ev, frm FROM mail").toArray()) sql.exec("UPDATE mail SET cat = ? WHERE ev = ?", categoryOf(r.frm), r.ev);
    }
    // 显示偏好与转发规则: 键值 JSON, 读多写少, 内存缓存
    sql.exec("CREATE TABLE IF NOT EXISTS mail_conf (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    // 旧版把信头 To 的中转地址 (repo@noreply.github.com) 当账号, 真实地址已无从还原, 归为未知;
    // 新信入库前已过滤中转地址, 只需修一次, 记个标记, 不再每次唤醒扫全表 (#169)
    if (!stable(sql, "mail_conf", "SELECT 1 FROM mail_conf WHERE k = ?", KEY_RELAY_FIXED).length) {
      for (const r of sql.exec<{ account: string }>("SELECT DISTINCT account FROM mail").toArray()) {
        if (isRelayAddress(r.account)) sql.exec("UPDATE mail SET account = ? WHERE account = ?", MAIL_ACCOUNT_UNKNOWN, r.account);
      }
      sql.exec("INSERT INTO mail_conf (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", KEY_RELAY_FIXED, "true");
    }
    // 规则转发过的信 (按去重键): 重投时不再转, 转完删掉的也不会复活; 保留 30 天
    sql.exec("CREATE TABLE IF NOT EXISTS mail_fwd (dedupe TEXT PRIMARY KEY, ts INTEGER NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS mail_ts ON mail (ts)");
    sql.exec("CREATE INDEX IF NOT EXISTS mail_cat ON mail (cat, ts)");
    sql.exec("CREATE INDEX IF NOT EXISTS mail_vendor ON mail (vendor, ts)");
    sql.exec("CREATE INDEX IF NOT EXISTS mail_account ON mail (account, ts)");
    // 放在上面两段修旧行之后: 版本对时只读这一行标记, 不碰 DDL
    if (this.getConf<number | null>(KEY_FACET_VER, null) !== FACET_VER) this.setupFacets();
  }

  private setupFacets(): void {
    for (const [name] of FACET_TRIGGERS) this.sql.exec(`DROP TRIGGER IF EXISTS ${name}`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS mail_facet (col TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, m INTEGER NOT NULL, f TEXT NOT NULL, PRIMARY KEY (col, k)) WITHOUT ROWID");
    this.sql.exec("DELETE FROM mail_facet");
    for (const col of FACET_COLS) {
      this.sql.exec(`INSERT INTO mail_facet (col, k, n, m, f) SELECT '${col}', mm.${col}, COUNT(*), MAX(mm.ts), mm.frm FROM mail mm ${FACET_ALIVE} WHERE mm.${col} IS NOT NULL GROUP BY mm.${col}`);
    }
    for (const [name, when, cond, body] of FACET_TRIGGERS) this.sql.exec(`CREATE TRIGGER ${name} ${when} FOR EACH ROW WHEN ${cond} BEGIN\n${body}\nEND`);
    this.setConf(KEY_FACET_VER, FACET_VER);
  }

  add(r: MailRow): void {
    this.sql.exec("INSERT INTO mail (ev, ts, account, vendor, frm, subj, cat) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (ev) DO UPDATE SET ts = excluded.ts, account = excluded.account, vendor = excluded.vendor, frm = excluded.frm, subj = excluded.subj, cat = excluded.cat", r.ev, r.ts, r.account, r.vendor, r.frm, r.subj.toLowerCase(), r.cat);
  }

  private conf = new Map<string, unknown>();

  /** 读设置, 没有时给默认值。 */
  getConf<T>(k: string, fallback: T): T {
    if (!this.conf.has(k)) {
      const row = stable<{ v: string }>(this.sql, "mail_conf", "SELECT v FROM mail_conf WHERE k = ?", k)[0];
      this.conf.set(k, row ? JSON.parse(row.v) : fallback);
    }
    return this.conf.get(k) as T;
  }

  setConf(k: string, v: unknown): void {
    this.sql.exec("INSERT INTO mail_conf (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v));
    this.conf.set(k, v);
  }

  forwarded(dedupe: string): boolean {
    return this.sql.exec("SELECT 1 FROM mail_fwd WHERE dedupe = ?", dedupe).toArray().length > 0;
  }

  markForwarded(dedupe: string, now = Date.now()): void {
    this.sql.exec("INSERT INTO mail_fwd (dedupe, ts) VALUES (?, ?) ON CONFLICT (dedupe) DO UPDATE SET ts = excluded.ts", dedupe, now);
  }

  /** 按时间倒序的事件 id; 多取一条用来判断还有没有更早的。 */
  list(q: MailQuery): string[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (q.vendor) (where.push("m.vendor = ?"), args.push(q.vendor));
    if (q.account !== undefined) (where.push("m.account = ?"), args.push(q.account));
    if (q.category) (where.push("m.cat = ?"), args.push(q.category));
    if (q.before) (where.push("m.ts < ?"), args.push(q.before));
    // 关键词只扫索引表 (短字段), 不碰消息正文
    if (q.q) (where.push(`(m.subj LIKE ? ESCAPE '${LIKE_ESCAPE}' OR m.frm LIKE ? ESCAPE '${LIKE_ESCAPE}')`), args.push(likeOf(q.q), likeOf(q.q)));
    const cond = where.length ? `WHERE ${where.join(" AND ")}` : "";
    return this.sql
      .exec<IdRow>(`SELECT m.ev FROM mail m ${ALIVE} ${cond} ORDER BY m.ts DESC LIMIT ?`, ...args, q.limit + 1)
      .toArray()
      .map((r) => r.ev);
  }

  /** 筛选计数: 只读计数表 (一格一行), 由触发器随写入维护。 */
  facets(): MailFacets {
    const by: Record<FacetCol, MailFacet[]> = { vendor: [], account: [], cat: [] };
    for (const r of this.sql.exec<FacetRow>("SELECT col, k, n, m, f FROM mail_facet ORDER BY col, m DESC").toArray()) by[r.col]?.push({ key: r.k, count: r.n, last: r.m, from: r.f });
    return { vendors: by.vendor, accounts: by.account, categories: by.cat };
  }

  /** 消息已被删掉的索引行, 每天扫一次; 按 ev.id 逐行查, 不扫整张消息表。 */
  prune(): number {
    this.sql.exec("DELETE FROM mail_fwd WHERE ts < ?", Date.now() - FWD_KEEP_MS);
    return this.sql.exec("DELETE FROM mail WHERE NOT EXISTS (SELECT 1 FROM ev e WHERE e.id = mail.ev AND e.gone IS NULL)").rowsWritten;
  }
}
