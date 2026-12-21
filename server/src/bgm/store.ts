/** 一个账号的 bgm 连接: token / refresh 是密文 (AES-GCM), 明文只在出网那一刻解开。 */
export type Link = { via: "oauth" | "pat"; token: string; refresh: string; exp: number; user: string };
type LinkRow = { via: string; token: string; refresh: string; exp: number; user_: string };
export type Cached = { at: number; body: string };

export type BgmTables = { link: string; state: string; cache: string };

/**
 * 连接按账号一行; OAuth state 一次性, 取出即删; 缓存一个键一行 (每日放送全站共用, 搜索按词, 收藏按账号)。
 */
export class BgmStore {
  private ready = false;
  constructor(
    private readonly sql: SqlStorage,
    private readonly t: BgmTables,
  ) {}

  private init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.link} (u TEXT PRIMARY KEY, via TEXT NOT NULL, token TEXT NOT NULL, refresh TEXT NOT NULL, exp INTEGER NOT NULL, user_ TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.state} (s TEXT PRIMARY KEY, u TEXT NOT NULL, exp INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.cache} (k TEXT PRIMARY KEY, u TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)`);
  }

  link(u: string): Link | null {
    this.init();
    const r = this.sql.exec<LinkRow>(`SELECT via, token, refresh, exp, user_ FROM ${this.t.link} WHERE u = ?`, u).toArray()[0];
    if (!r) return null;
    return { via: r.via === "pat" ? "pat" : "oauth", token: r.token, refresh: r.refresh, exp: r.exp, user: r.user_ };
  }

  putLink(u: string, l: Link): void {
    this.init();
    this.sql.exec(`INSERT OR REPLACE INTO ${this.t.link} (u, via, token, refresh, exp, user_) VALUES (?, ?, ?, ?, ?, ?)`, u, l.via, l.token, l.refresh, l.exp, l.user);
  }

  /** 断开: 连接与这个账号的收藏缓存一起删。 */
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
    this.sql.exec(`INSERT OR REPLACE INTO ${this.t.cache} (k, u, at, body) VALUES (?, ?, ?, ?)`, k, u, at, body);
  }

  /** 删掉某个前缀下早于 before 的缓存 (搜索词是开放的, 不清会一直涨)。 */
  prune(prefix: string, before: number): void {
    this.init();
    this.sql.exec(`DELETE FROM ${this.t.cache} WHERE k LIKE ? AND at < ?`, `${prefix}%`, before);
  }

  /** 删号或撤插件时清掉这个账号的全部数据, 返回删掉的行数。 */
  purge(u: string): number {
    return this.unlink(u) + this.sql.exec(`DELETE FROM ${this.t.state} WHERE u = ?`, u).rowsWritten;
  }
}
