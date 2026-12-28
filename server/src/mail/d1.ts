import type { MailFacet, MailFacets } from "@hx-aioa/protocol";

// 邮件索引放临时邮箱的 D1 (TEMP_MAIL_DB, 另一份额度): 一封信一行, 筛选计数随写入在同一批里增量维护; D1 看不到 Hub 的 ev, 消息还在不在由调用方判
export type MailRow = { ev: string; ts: number; account: string; vendor: string; frm: string; subj: string; cat: string };
export type MailQuery = { vendor?: string; account?: string; category?: string; before?: number; q?: string; limit: number };
type FacetCol = "vendor" | "account" | "cat";
type FacetRow = { col: FacetCol; k: string; n: number; m: number; f: string };
type Stmt = { sql: string; args: (string | number)[] };

export const MAIL_T = "aioa_mail";
export const FACET_T = "aioa_mail_facet";
export const CONF_T = "aioa_mail_conf";
export const FWD_T = "aioa_mail_fwd";
export const FACET_COLS: readonly FacetCol[] = ["vendor", "account", "cat"];
const LIKE_ESCAPE = "\\";
const likeOf = (q: string) => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => LIKE_ESCAPE + c)}%`;
// 一批里删的条数: IN 列表是字面量, 不占绑定参数 (D1 每条最多 100 个)
const DROP_CHUNK = 200;
// 一句里绑定的去重键个数 (D1 每条最多 100 个绑定参数)
const IN_CHUNK = 90;

// 主键即表 (WITHOUT ROWID): 一封新信写 1 行加 4 个索引
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ${MAIL_T} (ev TEXT PRIMARY KEY, ts INTEGER NOT NULL, account TEXT NOT NULL, vendor TEXT NOT NULL, frm TEXT NOT NULL, subj TEXT NOT NULL, cat TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS ${MAIL_T}_ts ON ${MAIL_T} (ts)`,
  `CREATE INDEX IF NOT EXISTS ${MAIL_T}_cat ON ${MAIL_T} (cat, ts)`,
  `CREATE INDEX IF NOT EXISTS ${MAIL_T}_vendor ON ${MAIL_T} (vendor, ts)`,
  `CREATE INDEX IF NOT EXISTS ${MAIL_T}_account ON ${MAIL_T} (account, ts)`,
  `CREATE TABLE IF NOT EXISTS ${FACET_T} (col TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, m INTEGER NOT NULL, f TEXT NOT NULL, PRIMARY KEY (col, k)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS ${CONF_T} (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS ${FWD_T} (dedupe TEXT PRIMARY KEY, ts INTEGER NOT NULL) WITHOUT ROWID`,
];

/** SQL 字符串字面量: 单引号成对, 去掉 NUL。 */
export const lit = (v: string | number): string => (typeof v === "number" ? String(Math.trunc(v)) : `'${v.replace(/\0/g, "").replace(/'/g, "''")}'`);

// 旧值所在的那一行 (where 里只有 ev 与比较用的值); 计数格减一, 删掉的是这一格最新的信时按 (col, ts) 索引倒序取下一封 (跳过它自己)
function decOf(col: FacetCol, where: string, args: (string | number)[], ev: string): Stmt[] {
  const old = `(SELECT ${col} AS k, ts FROM ${MAIL_T} WHERE ${where}) x`;
  return [
    { sql: `DELETE FROM ${FACET_T} WHERE col = ? AND n <= 1 AND k IN (SELECT ${col} FROM ${MAIL_T} WHERE ${where})`, args: [col, ...args] },
    { sql: `UPDATE ${FACET_T} SET n = n - 1 FROM ${old} WHERE ${FACET_T}.col = ? AND ${FACET_T}.k = x.k AND x.ts < ${FACET_T}.m`, args: [...args, col] },
    // 计数已错位查不到下一封时 OR IGNORE 跳过 (NOT NULL), 不让写信报错
    {
      sql: `UPDATE OR IGNORE ${FACET_T} SET n = n - 1, (m, f) = (SELECT mm.ts, mm.frm FROM ${MAIL_T} mm WHERE mm.${col} = x.k AND mm.ev <> ? ORDER BY mm.ts DESC LIMIT 1) FROM ${old} WHERE ${FACET_T}.col = ? AND ${FACET_T}.k = x.k AND x.ts >= ${FACET_T}.m`,
      args: [ev, ...args, col],
    },
  ];
}

const SAME = "ts = ? AND account = ? AND vendor = ? AND frm = ? AND cat = ?";
const sameArgs = (r: MailRow) => [r.ts, r.account, r.vendor, r.frm, r.cat];

/** 一封信的索引写入: 旧值减, 新值加, 最后换行; 与旧值一样的计数不动, 整行一样就一行不写。 */
export function addStmts(r: MailRow): Stmt[] {
  const where = `ev = ? AND NOT (${SAME})`;
  const args = [r.ev, ...sameArgs(r)];
  const dec = FACET_COLS.flatMap((c) => decOf(c, where, args, r.ev));
  const inc = FACET_COLS.map((c) => ({
    sql: `INSERT INTO ${FACET_T} (col, k, n, m, f) SELECT ?, ?, 1, ?, ? WHERE NOT EXISTS (SELECT 1 FROM ${MAIL_T} WHERE ev = ? AND ${SAME}) ON CONFLICT (col, k) DO UPDATE SET n = n + 1, m = max(m, excluded.m), f = CASE WHEN excluded.m >= m THEN excluded.f ELSE f END`,
    args: [c, r[c], r.ts, r.frm, r.ev, ...sameArgs(r)],
  }));
  const cols = ["ts", "account", "vendor", "frm", "subj", "cat"];
  const row = {
    sql: `INSERT INTO ${MAIL_T} (ev, ${cols.join(", ")}) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (ev) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")} WHERE ${cols.map((c) => `${c} IS NOT excluded.${c}`).join(" OR ")}`,
    args: [r.ev, r.ts, r.account, r.vendor, r.frm, r.subj.toLowerCase(), r.cat],
  };
  return [...dec, ...inc, row];
}

export function deleteStmts(ev: string): Stmt[] {
  return [...FACET_COLS.flatMap((c) => decOf(c, "ev = ?", [ev], ev)), { sql: `DELETE FROM ${MAIL_T} WHERE ev = ?`, args: [ev] }];
}

/** 计数整份按索引表重算 (迁移与对账后用)。 */
export function rebuildFacetStmts(): Stmt[] {
  return [{ sql: `DELETE FROM ${FACET_T}`, args: [] }, ...FACET_COLS.map((c) => ({ sql: `INSERT INTO ${FACET_T} (col, k, n, m, f) SELECT '${c}', ${c}, COUNT(*), MAX(ts), frm FROM ${MAIL_T} GROUP BY ${c}`, args: [] }))];
}

/** D1 上的读写; 没绑 D1 (本地开发, 单测) 时 db 为 null, 写都跳过, 读都是空。 */
export class MailD1 {
  private ready: Promise<void> | null = null;

  constructor(readonly db: D1Database | null) {}

  private st(s: Stmt): D1PreparedStatement {
    return this.db!.prepare(s.sql).bind(...s.args);
  }

  /** 每个实例建一次表 (CREATE IF NOT EXISTS 一批); 失败下次再试。 */
  ensure(): Promise<void> {
    if (!this.db) return Promise.resolve();
    this.ready ??= this.db
      .batch(SCHEMA.map((q) => this.db!.prepare(q)))
      .then(() => undefined)
      .catch((e: unknown) => {
        this.ready = null;
        throw e;
      });
    return this.ready;
  }

  async run(stmts: Stmt[]): Promise<D1Result[]> {
    if (!this.db || !stmts.length) return [];
    await this.ensure();
    return this.db.batch(stmts.map((s) => this.st(s)));
  }

  add(r: MailRow): Promise<unknown> {
    return this.run(addStmts(r));
  }

  remove(ev: string): Promise<unknown> {
    return this.run(deleteStmts(ev));
  }

  wipe(): Promise<unknown> {
    return this.run([
      { sql: `DELETE FROM ${MAIL_T}`, args: [] },
      { sql: `DELETE FROM ${FACET_T}`, args: [] },
    ]);
  }

  /** 停用并清除: 四张表都清空, 返回删掉的行数。 */
  async purge(): Promise<number> {
    const out = await this.run([MAIL_T, FACET_T, CONF_T, FWD_T].map((t) => ({ sql: `DELETE FROM ${t}`, args: [] })));
    return out.reduce((n, r) => n + (r.meta?.changes ?? 0), 0);
  }

  private async all<T>(sql: string, ...args: (string | number)[]): Promise<T[]> {
    if (!this.db) return [];
    await this.ensure();
    return (await this.db.prepare(sql).bind(...args).all<T>()).results;
  }

  /** 按时间倒序的事件 id; 多取一条用来判断还有没有更早的。 */
  async list(q: MailQuery): Promise<string[]> {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (q.vendor) (where.push("vendor = ?"), args.push(q.vendor));
    if (q.account !== undefined) (where.push("account = ?"), args.push(q.account));
    if (q.category) (where.push("cat = ?"), args.push(q.category));
    if (q.before) (where.push("ts < ?"), args.push(q.before));
    // 关键词只扫索引表 (短字段), 不碰消息正文
    if (q.q) (where.push(`(subj LIKE ? ESCAPE '${LIKE_ESCAPE}' OR frm LIKE ? ESCAPE '${LIKE_ESCAPE}')`), args.push(likeOf(q.q), likeOf(q.q)));
    const cond = where.length ? `WHERE ${where.join(" AND ")}` : "";
    return (await this.all<{ ev: string }>(`SELECT ev FROM ${MAIL_T} ${cond} ORDER BY ts DESC LIMIT ?`, ...args, q.limit + 1)).map((r) => r.ev);
  }

  /** 筛选计数: 只读计数表 (一格一行)。 */
  async facets(): Promise<MailFacets> {
    const by: Record<FacetCol, MailFacet[]> = { vendor: [], account: [], cat: [] };
    for (const r of await this.all<FacetRow>(`SELECT col, k, n, m, f FROM ${FACET_T} ORDER BY col, m DESC`)) by[r.col]?.push({ key: r.k, count: r.n, last: r.m, from: r.f });
    return { vendors: by.vendor, accounts: by.account, categories: by.cat };
  }

  async confAll(): Promise<{ k: string; v: string }[]> {
    return this.all<{ k: string; v: string }>(`SELECT k, v FROM ${CONF_T}`);
  }

  setConf(k: string, v: string): Promise<unknown> {
    return this.run([{ sql: `INSERT INTO ${CONF_T} (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`, args: [k, v] }]);
  }

  delConf(k: string): Promise<unknown> {
    return this.run([{ sql: `DELETE FROM ${CONF_T} WHERE k = ?`, args: [k] }]);
  }

  async forwarded(dedupe: string): Promise<boolean> {
    return (await this.all(`SELECT 1 AS x FROM ${FWD_T} WHERE dedupe = ?`, dedupe)).length > 0;
  }

  /** 一批收信 (#2021) 的转发记录一次查: 返回其中转发过的去重键。 */
  async forwardedMany(dedupes: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    for (let i = 0; i < dedupes.length; i += IN_CHUNK) {
      const part = dedupes.slice(i, i + IN_CHUNK);
      for (const r of await this.all<{ dedupe: string }>(`SELECT dedupe FROM ${FWD_T} WHERE dedupe IN (${part.map(() => "?").join(", ")})`, ...part)) out.add(r.dedupe);
    }
    return out;
  }

  markForwarded(dedupe: string, now = Date.now()): Promise<unknown> {
    return this.run([{ sql: `INSERT INTO ${FWD_T} (dedupe, ts) VALUES (?, ?) ON CONFLICT (dedupe) DO UPDATE SET ts = excluded.ts`, args: [dedupe, now] }]);
  }

  /** 每天一次: 删过期的转发记录, 删消息已不在 (alive 之外) 的索引行, 有删就重算计数。返回删掉的索引行数。 */
  async reconcile(alive: ReadonlySet<string>, fwdBefore: number, keep: (ev: string) => boolean = () => false): Promise<number> {
    if (!this.db) return 0;
    return this.drop((await this.all<{ ev: string }>(`SELECT ev FROM ${MAIL_T}`)).map((r) => r.ev).filter((ev) => !alive.has(ev) && !keep(ev)), fwdBefore);
  }

  /** 自举对账翻页 (#23111): 索引里 ev 大于 after 的前 limit 个, 按 ev 排序; 整对改成每天一页, 扫的是 D1 不是 Hub 的 ev。 */
  async page(after: string, limit: number): Promise<string[]> {
    if (!this.db) return [];
    return (await this.all<{ ev: string }>(`SELECT ev FROM ${MAIL_T} WHERE ev > ? ORDER BY ev LIMIT ?`, after, limit)).map((r) => r.ev);
  }

  /** 增量对账 (#1544): 这些消息已撤回, 索引里有的删掉; 其余同 reconcile (删过期转发记录, 有删就重算计数)。返回删掉的索引行数。 */
  async dropGone(ids: string[], fwdBefore: number): Promise<number> {
    if (!this.db) return 0;
    const dead: string[] = [];
    for (let i = 0; i < ids.length; i += DROP_CHUNK) dead.push(...(await this.all<{ ev: string }>(`SELECT ev FROM ${MAIL_T} WHERE ev IN (${ids.slice(i, i + DROP_CHUNK).map(lit).join(", ")})`)).map((r) => r.ev));
    return this.drop(dead, fwdBefore);
  }

  private async drop(dead: string[], fwdBefore: number): Promise<number> {
    const drops: Stmt[] = [];
    for (let i = 0; i < dead.length; i += DROP_CHUNK) drops.push({ sql: `DELETE FROM ${MAIL_T} WHERE ev IN (${dead.slice(i, i + DROP_CHUNK).map(lit).join(", ")})`, args: [] });
    await this.run([{ sql: `DELETE FROM ${FWD_T} WHERE ts < ?`, args: [fwdBefore] }, ...drops, ...(dead.length ? rebuildFacetStmts() : [])]);
    return dead.length;
  }
}
