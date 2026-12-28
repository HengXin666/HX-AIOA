import type { ContextLevel, ContextMode, ContextRevision } from "@hx-aioa/protocol";

// 共享上下文 (#2127) 的两张表: 正文不进库 (存进主人的存储路由, file 列是文件 id), 这里只有
// ctx_rev: 每层每版一行 (scope, rev 主键开头, 按层取最新与历史走主键); ctx_ack: 每群每个 Agent 一行, 同一版同一方式不重写
type RevRow = { scope: string; rev: number; level: string; sha: string; file: string; by_id: string; by_name: string; reason: string; added: number; removed: number; at: number };
type AckRow = { who: string; name: string; rev: number; sha: string; mode: string; at: number };
export type ContextRevRecord = ContextRevision & { file: string };
export type ContextAckRecord = { who: string; name: string; rev: number; sha: string; mode: ContextMode; at: number };

const toRev = (r: RevRow): ContextRevRecord => ({ level: r.level as ContextLevel, scope: r.scope, rev: r.rev, sha: r.sha, file: r.file, by: { id: r.by_id, name: r.by_name }, reason: r.reason, added: r.added, removed: r.removed, at: r.at });

export class ContextStore {
  // 各层最新一版 (#2263 作用域文件的戳也读它): 只由本 store 写, 同一次唤醒里第一次读后留内存
  private readonly heads = new Map<string, ContextRevRecord | null>();

  constructor(private readonly sql: SqlStorage) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS ctx_rev (scope TEXT NOT NULL, rev INTEGER NOT NULL, level TEXT NOT NULL, sha TEXT NOT NULL, file TEXT NOT NULL, by_id TEXT NOT NULL, by_name TEXT NOT NULL, reason TEXT NOT NULL, added INTEGER NOT NULL, removed INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (scope, rev)) WITHOUT ROWID",
    );
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_ack (grp TEXT NOT NULL, who TEXT NOT NULL, name TEXT NOT NULL, rev INTEGER NOT NULL, sha TEXT NOT NULL, mode TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (grp, who)) WITHOUT ROWID");
  }

  /** 这一层的最新一版; 没写过返回 null。 */
  head(scope: string): ContextRevRecord | null {
    const hit = this.heads.get(scope);
    if (hit !== undefined) return hit;
    const r = this.sql.exec<RevRow>("SELECT * FROM ctx_rev WHERE scope = ? ORDER BY rev DESC LIMIT 1", scope).toArray()[0];
    const rec = r ? toRev(r) : null;
    this.heads.set(scope, rec);
    return rec;
  }

  get(scope: string, rev: number): ContextRevRecord | null {
    const r = this.sql.exec<RevRow>("SELECT * FROM ctx_rev WHERE scope = ? AND rev = ?", scope, rev).toArray()[0];
    return r ? toRev(r) : null;
  }

  /** 几层的修订历史, 新的在前。 */
  history(scopes: readonly string[], limit: number): ContextRevRecord[] {
    if (!scopes.length) return [];
    const q = `SELECT * FROM ctx_rev WHERE scope IN (${scopes.map(() => "?").join(", ")}) ORDER BY at DESC LIMIT ?`;
    return this.sql.exec<RevRow>(q, ...scopes, limit).toArray().map(toRev);
  }

  add(r: ContextRevRecord): void {
    this.sql.exec("INSERT INTO ctx_rev (scope, rev, level, sha, file, by_id, by_name, reason, added, removed, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", r.scope, r.rev, r.level, r.sha, r.file, r.by.id, r.by.name, r.reason, r.added, r.removed, r.at);
    this.heads.set(r.scope, r);
  }

  /** 正文文件不被清理: 群文件的引用计数 (refs <= 0 的一天后会被 sweep 删) 记一次, 删群时随群一起删。 */
  keepFile(id: string): void {
    this.sql.exec("UPDATE file SET refs = refs + 1 WHERE id = ?", id);
  }

  acks(grp: string, limit: number): ContextAckRecord[] {
    return this.sql.exec<AckRow>("SELECT who, name, rev, sha, mode, at FROM ctx_ack WHERE grp = ? ORDER BY at DESC LIMIT ?", grp, limit).toArray().map((r) => ({ ...r, mode: r.mode as ContextMode }));
  }

  /** 记回执; 同一版同一方式已记过就不写 (省写行), 返回是否写了。 */
  ack(grp: string, a: ContextAckRecord): boolean {
    const q = "INSERT INTO ctx_ack (grp, who, name, rev, sha, mode, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (grp, who) DO UPDATE SET name = excluded.name, rev = excluded.rev, sha = excluded.sha, mode = excluded.mode, at = excluded.at WHERE ctx_ack.sha <> excluded.sha OR ctx_ack.mode <> excluded.mode";
    return this.sql.exec(q, grp, a.who, a.name, a.rev, a.sha, a.mode, a.at).rowsWritten > 0;
  }

  dropChannel(grp: string): void {
    this.sql.exec("DELETE FROM ctx_ack WHERE grp = ?", grp);
    this.sql.exec("DELETE FROM ctx_rev WHERE scope = ?", `room:${grp}`);
    this.heads.delete(`room:${grp}`);
  }
}

