/** 一个账号的 bgm 连接: token / refresh 是密文 (AES-GCM), 明文只在出网那一刻解开。 */
export type Link = { via: "oauth" | "pat"; token: string; refresh: string; exp: number; user: string };
type LinkRow = { via: string; token: string; refresh: string; exp: number; user_: string };
export type Cached = { at: number; body: string };

export type BgmTables = { link: string; state: string; cache: string; pending: string; want: string; review: string };
/** 本地待写的评价 (#947): 评分, 短评, 标签还没写回 bgm; error 是最近一次失败的原因。 */
export type ReviewDraft = { subject: number; rate: number; comment: string; tags: string[]; at: number; error: string };
type ReviewRow = { subject: number; rate: number; comment: string; tags: string; at: number; error: string };
/** 本地待写的收藏状态 (#939): 想看 / 在看还没写回 bgm; error 是最近一次失败的原因。 */
export type Want = { subject: number; type: number; at: number; error: string };
/** 本地待写的进度 (#927): 看完第 ep 集还没写回 bgm; error 是最近一次失败的原因。 */
export type Pending = { subject: number; ep: number; at: number; error: string };

/**
 * 连接按账号一行; OAuth state 一次性, 取出即删; 缓存一个键一行 (每日放送全站共用, 搜索按词, 收藏按账号)。
 */

/** 前缀区间的上界: 末字符加一 ("s:" -> "s;"), 主键按字节序比较, 区间正好是这个前缀下的全部键。 */
export const prefixEnd = (prefix: string): string => prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);

export class BgmStore {
  private ready = false;
  constructor(
    private readonly sql: SqlStorage,
    private readonly t: BgmTables,
  ) {}

  /** 建表 (#1751): Hub 的 init 里先调一次, 之后的懒调由 SchemaVer 跳过。 */
  init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.link} (u TEXT PRIMARY KEY, via TEXT NOT NULL, token TEXT NOT NULL, refresh TEXT NOT NULL, exp INTEGER NOT NULL, user_ TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.state} (s TEXT PRIMARY KEY, u TEXT NOT NULL, exp INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.cache} (k TEXT PRIMARY KEY, u TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.review} (u TEXT NOT NULL, subject INTEGER NOT NULL, rate INTEGER NOT NULL, comment TEXT NOT NULL, tags TEXT NOT NULL, at INTEGER NOT NULL, error TEXT NOT NULL, PRIMARY KEY (u, subject))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.want} (u TEXT NOT NULL, subject INTEGER NOT NULL, type INTEGER NOT NULL, at INTEGER NOT NULL, error TEXT NOT NULL, PRIMARY KEY (u, subject))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.pending} (u TEXT NOT NULL, subject INTEGER NOT NULL, ep INTEGER NOT NULL, at INTEGER NOT NULL, error TEXT NOT NULL, PRIMARY KEY (u, subject))`);
  }

  pending(u: string): Pending[] {
    this.init();
    return this.sql.exec<Pending>(`SELECT subject, ep, at, error FROM ${this.t.pending} WHERE u = ? ORDER BY at`, u).toArray();
  }

  /** 同一部番只留一行, 记最新的 ep (连点几次就是看完最后那一集)。 */
  putPending(u: string, p: Pending): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.t.pending} (u, subject, ep, at, error) VALUES (?, ?, ?, ?, ?) ON CONFLICT (u, subject) DO UPDATE SET ep = excluded.ep, at = excluded.at, error = excluded.error`, u, p.subject, p.ep, p.at, p.error);
  }

  /** 写上了才删; 只删 ep 不超过写上的那一行 (写的同时又点了一次, 新的留着)。 */
  dropPending(u: string, subject: number, upTo: number): void {
    this.init();
    this.sql.exec(`DELETE FROM ${this.t.pending} WHERE u = ? AND subject = ? AND ep <= ?`, u, subject, upTo);
  }

  /** 这个账号的收藏缓存作废 (写回进度后下次打开重取)。 */
  reviews(u: string): ReviewDraft[] {
    this.init();
    return this.sql.exec<ReviewRow>(`SELECT subject, rate, comment, tags, at, error FROM ${this.t.review} WHERE u = ? ORDER BY at`, u).toArray().map((r) => ({ ...r, tags: JSON.parse(r.tags) as string[] }));
  }

  review(u: string, subject: number): ReviewDraft | null {
    this.init();
    const r = this.sql.exec<ReviewRow>(`SELECT subject, rate, comment, tags, at, error FROM ${this.t.review} WHERE u = ? AND subject = ?`, u, subject).toArray()[0];
    return r ? { ...r, tags: JSON.parse(r.tags) as string[] } : null;
  }

  putReview(u: string, r: ReviewDraft): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.t.review} (u, subject, rate, comment, tags, at, error) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (u, subject) DO UPDATE SET rate = excluded.rate, comment = excluded.comment, tags = excluded.tags, at = excluded.at, error = excluded.error`, u, r.subject, r.rate, r.comment, JSON.stringify(r.tags), r.at, r.error);
  }

  dropReview(u: string, subject: number): void {
    this.init();
    this.sql.exec(`DELETE FROM ${this.t.review} WHERE u = ? AND subject = ?`, u, subject);
  }

  wants(u: string): Want[] {
    this.init();
    return this.sql.exec<Want>(`SELECT subject, type, at, error FROM ${this.t.want} WHERE u = ? ORDER BY at`, u).toArray();
  }

  putWant(u: string, w: Want): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.t.want} (u, subject, type, at, error) VALUES (?, ?, ?, ?, ?) ON CONFLICT (u, subject) DO UPDATE SET type = excluded.type, at = excluded.at, error = excluded.error`, u, w.subject, w.type, w.at, w.error);
  }

  dropWant(u: string, subject: number): void {
    this.init();
    this.sql.exec(`DELETE FROM ${this.t.want} WHERE u = ? AND subject = ?`, u, subject);
  }

  /** 收藏变了: 在看列表与这部番的 "我的状态" 缓存作废。 */
  dropMine(u: string, subject: number): void {
    this.init();
    this.sql.exec(`DELETE FROM ${this.t.cache} WHERE u = ? AND (k LIKE 'c:%' OR k = ?)`, u, `m:${u}:${subject}`);
  }

  dropCollections(u: string): void {
    this.init();
    // 收藏列表 (c:) 与单部我的状态 (m:) 一起作废, 详情里的进度不滞后 (#8710 收尾)
    this.sql.exec(`DELETE FROM ${this.t.cache} WHERE u = ? AND (k LIKE 'c:%' OR k LIKE 'm:%')`, u);
  }

  link(u: string): Link | null {
    this.init();
    const r = this.sql.exec<LinkRow>(`SELECT via, token, refresh, exp, user_ FROM ${this.t.link} WHERE u = ?`, u).toArray()[0];
    if (!r) return null;
    return { via: r.via === "pat" ? "pat" : "oauth", token: r.token, refresh: r.refresh, exp: r.exp, user: r.user_ };
  }

  putLink(u: string, l: Link): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.t.link} (u, via, token, refresh, exp, user_) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (u) DO UPDATE SET via = excluded.via, token = excluded.token, refresh = excluded.refresh, exp = excluded.exp, user_ = excluded.user_`, u, l.via, l.token, l.refresh, l.exp, l.user);
  }

  /** 断开: 连接与这个账号的收藏缓存一起删; 本地待写的进度留着, 重新连接后还能写回。 */
  unlink(u: string): number {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.t.link} WHERE u = ?`, u).rowsWritten + this.sql.exec(`DELETE FROM ${this.t.cache} WHERE u = ?`, u).rowsWritten;
  }

  putState(s: string, u: string, exp: number): void {
    this.init();
    this.sql.exec(`DELETE FROM ${this.t.state} WHERE exp < ?`, Date.now());
    this.sql.exec(`INSERT INTO ${this.t.state} (s, u, exp) VALUES (?, ?, ?)`, s, u, exp);
  }

  /** 取出即删: 同一个 state 只能用一次; 返回它属于哪个账号与到期时间。 */
  takeState(s: string): { u: string; exp: number } | null {
    this.init();
    const r = this.sql.exec<{ u: string; exp: number }>(`DELETE FROM ${this.t.state} WHERE s = ? RETURNING u, exp`, s).toArray()[0];
    return r ?? null;
  }

  cached(k: string): Cached | null {
    this.init();
    return this.sql.exec<Cached>(`SELECT at, body FROM ${this.t.cache} WHERE k = ?`, k).toArray()[0] ?? null;
  }

  /** u 为空串表示全站共用 (每日放送, 搜索)。 */
  putCache(k: string, u: string, at: number, body: string): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.t.cache} (k, u, at, body) VALUES (?, ?, ?, ?) ON CONFLICT (k) DO UPDATE SET u = excluded.u, at = excluded.at, body = excluded.body`, k, u, at, body);
  }

  /**
   * 删掉某个前缀下早于 before 的缓存 (搜索词是开放的, 不清会一直涨)。
   * 按主键区间 [prefix, 前缀末字符 + 1) 删 (#H2): 原来 `k LIKE 'p%'` 不区分大小写, 用不上主键索引, 每次扫整张缓存表。
   */
  prune(prefix: string, before: number): number {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.t.cache} WHERE k >= ? AND k < ? AND at < ?`, prefix, prefixEnd(prefix), before).rowsWritten;
  }

  /** 删号或撤插件时清掉这个账号的全部数据, 返回删掉的行数。 */
  purge(u: string): number {
    return this.unlink(u) + this.sql.exec(`DELETE FROM ${this.t.state} WHERE u = ?`, u).rowsWritten + this.sql.exec(`DELETE FROM ${this.t.pending} WHERE u = ?`, u).rowsWritten + this.sql.exec(`DELETE FROM ${this.t.want} WHERE u = ?`, u).rowsWritten + this.sql.exec(`DELETE FROM ${this.t.review} WHERE u = ?`, u).rowsWritten;
  }
}
