import { fileKindOf, fileScope, type FileEntry, type FileLevel, type FileRevision } from "@hx-aioa/protocol";

// 作用域文件 (#2263) 的两张表: 正文不进库 (存进主人的存储路由, file 列是文件 id), 这里只有
// space_file: 每层每个路径一行当前版 (删了留行, deleted 为 1, 再写接着编号); space_rev: 每次写或删一行, 主键 (scope, path, rev)
type FileRow = { scope: string; path: string; level: string; rev: number; sha: string; size: number; file: string; by_id: string; by_name: string; at: number; deleted: number };
type RevRow = FileRow & { reason: string };
export type SpaceRecord = FileEntry & { file: string; deleted: boolean };
export type SpaceRevRecord = FileRevision & { file: string };

const DDL = [
  "CREATE TABLE IF NOT EXISTS space_file (scope TEXT NOT NULL, path TEXT NOT NULL, level TEXT NOT NULL, rev INTEGER NOT NULL, sha TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL, by_id TEXT NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL, deleted INTEGER NOT NULL, PRIMARY KEY (scope, path)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS space_rev (scope TEXT NOT NULL, path TEXT NOT NULL, rev INTEGER NOT NULL, level TEXT NOT NULL, sha TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL, by_id TEXT NOT NULL, by_name TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, deleted INTEGER NOT NULL, PRIMARY KEY (scope, path, rev)) WITHOUT ROWID",
];

/** 两张表 (#1751): Hub 的 init 里第一次建; 请求里的兜底由 SchemaVer 跳过。 */
export function spaceSchema(sql: SqlStorage): void {
  for (const d of DDL) sql.exec(d);
}

const toRec = (r: FileRow): SpaceRecord => ({
  level: r.level as FileLevel,
  scope: r.scope,
  path: r.path,
  kind: fileKindOf(r.path)!,
  rev: r.rev,
  sha: r.sha,
  size: r.size,
  by: { id: r.by_id, name: r.by_name },
  at: r.at,
  file: r.file,
  deleted: r.deleted === 1,
});
const toRev = (r: RevRow): SpaceRevRecord => ({ level: r.level as FileLevel, scope: r.scope, path: r.path, rev: r.rev, sha: r.sha, size: r.size, by: { id: r.by_id, name: r.by_name }, reason: r.reason, at: r.at, deleted: r.deleted === 1, file: r.file });

export class SpaceStore {
  private ready = false;
  // 每层的索引行 (含删了的): 只由本 store 写, 同一次唤醒里第一次读后留内存, 写时就地改; 戳与树都从这里合成, 不读正文
  private readonly scopes = new Map<string, Map<string, SpaceRecord>>();

  constructor(private readonly sql: SqlStorage) {}

  private db(): SqlStorage {
    if (!this.ready) (spaceSchema(this.sql), (this.ready = true));
    return this.sql;
  }

  /** 几层的索引行: 没在内存的层合成一条按主键前缀的查询, 没有文件的层 0 行。 */
  rows(scopes: readonly string[]): SpaceRecord[] {
    const miss = scopes.filter((s) => !this.scopes.has(s));
    if (miss.length) {
      for (const s of miss) this.scopes.set(s, new Map());
      const q = `SELECT * FROM space_file WHERE scope IN (${miss.map(() => "?").join(", ")})`;
      for (const r of this.db().exec<FileRow>(q, ...miss).toArray()) this.scopes.get(r.scope)!.set(r.path, toRec(r));
    }
    return scopes.flatMap((s) => [...this.scopes.get(s)!.values()]);
  }

  one(scope: string, path: string): SpaceRecord | null {
    this.rows([scope]);
    return this.scopes.get(scope)!.get(path) ?? null;
  }

  /** 一层里还在的文件数。 */
  count(scope: string): number {
    return this.rows([scope]).filter((r) => !r.deleted).length;
  }

  /** 记一版: 索引行 upsert 一行, 修订插一行。 */
  put(r: SpaceRevRecord): SpaceRecord {
    const db = this.db();
    const del = r.deleted ? 1 : 0;
    db.exec(
      "INSERT INTO space_file (scope, path, level, rev, sha, size, file, by_id, by_name, at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (scope, path) DO UPDATE SET level = excluded.level, rev = excluded.rev, sha = excluded.sha, size = excluded.size, file = excluded.file, by_id = excluded.by_id, by_name = excluded.by_name, at = excluded.at, deleted = excluded.deleted",
      r.scope, r.path, r.level, r.rev, r.sha, r.size, r.file, r.by.id, r.by.name, r.at, del,
    );
    db.exec(
      "INSERT INTO space_rev (scope, path, rev, level, sha, size, file, by_id, by_name, reason, at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      r.scope, r.path, r.rev, r.level, r.sha, r.size, r.file, r.by.id, r.by.name, r.reason, r.at, del,
    );
    const rec: SpaceRecord = { level: r.level, scope: r.scope, path: r.path, kind: fileKindOf(r.path)!, rev: r.rev, sha: r.sha, size: r.size, by: r.by, at: r.at, file: r.file, deleted: r.deleted };
    this.rows([r.scope]);
    this.scopes.get(r.scope)!.set(r.path, rec);
    return rec;
  }

  /** 一个文件的修订历史, 新的在前 (主键倒序)。 */
  history(scope: string, path: string, limit: number): SpaceRevRecord[] {
    return this.db().exec<RevRow>("SELECT * FROM space_rev WHERE scope = ? AND path = ? ORDER BY rev DESC LIMIT ?", scope, path, limit).toArray().map(toRev);
  }

  /** 正文文件不被清理: 文件表的引用计数记一次 (同共享上下文)。 */
  keepFile(id: string): void {
    this.sql.exec("UPDATE file SET refs = refs + 1 WHERE id = ?", id);
  }

  dropChannel(grp: string): void {
    const scope = fileScope("room", grp);
    const db = this.db();
    db.exec("DELETE FROM space_file WHERE scope = ?", scope);
    db.exec("DELETE FROM space_rev WHERE scope = ?", scope);
    this.scopes.delete(scope);
  }
}
