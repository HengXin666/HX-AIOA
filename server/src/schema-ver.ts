// 判表判列的结果存起来 (#1174): 各 Store 每次唤醒都用 pragma_table_info 看表在不在, 列在不在, 每次读列数那么多行。
// 这里按语句把结果记在内存, 并整份存进 schema_ver 的一行, 新唤醒读这一行就够; 表结构只会被本 DO 的语句改,
// 看到 ALTER TABLE t, DROP TABLE t, 或真建出表 t 的 CREATE TABLE (写了行), 就作废 t 的记录, 下次照常查库。
// 不用人工改版本号: 新代码多出的判列语句第一次照常查库再补进来。

type Hit = { t: string; rows: Record<string, unknown>[] };
type Snap = Record<string, Hit>;

const KEY = "pragma";
const PRAGMA = /pragma_table_info\(\s*(?:'([^']+)'|\?)\s*\)/i;
const DDL = /^\s*(CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE|DROP\s+TABLE|ALTER\s+TABLE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?["`[]?(\w+)/i;
const RENAME = /RENAME\s+TO\s+["`[]?(\w+)/i;

/** 查库结果当成游标给调用方: 服务端只用 toArray / one / 逐行取。 */
function cursorOf(rows: Record<string, unknown>[]): SqlStorageCursor<Record<string, SqlStorageValue>> {
  const copy = () => rows.map((r) => ({ ...r }));
  const it = copy()[Symbol.iterator]();
  const cur = {
    toArray: copy,
    one: () => {
      if (rows.length !== 1) throw new Error(`Expected exactly one result from SQL query, but got ${rows.length}.`);
      return { ...rows[0] };
    },
    next: () => it.next(),
    raw: () => copy().map((r) => Object.values(r))[Symbol.iterator](),
    [Symbol.iterator]() {
      return cur;
    },
    columnNames: rows[0] ? Object.keys(rows[0]) : [],
    rowsRead: 0,
    rowsWritten: 0,
  };
  return cur as unknown as SqlStorageCursor<Record<string, SqlStorageValue>>;
}

export class SchemaVer {
  private snap: Snap | null = null;

  constructor(private readonly sql: SqlStorage) {}

  private load(): Snap {
    if (this.snap) return this.snap;
    this.sql.exec("CREATE TABLE IF NOT EXISTS schema_ver (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
    const v = this.sql.exec<{ v: string }>("SELECT v FROM schema_ver WHERE k = ?", KEY).toArray()[0]?.v;
    let snap: Snap = {};
    try {
      if (v) snap = JSON.parse(v) as Snap;
    } catch {
      // 坏了就当没有, 重新查
    }
    this.snap = snap;
    return snap;
  }

  private save(): void {
    this.sql.exec("INSERT INTO schema_ver (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", KEY, JSON.stringify(this.snap ?? {}));
  }

  /** 表 t 的记录作废; 有记录被删才写库。 */
  private forget(t: string): void {
    const snap = this.load();
    let hit = false;
    for (const [q, h] of Object.entries(snap)) {
      if (h.t.toLowerCase() === t.toLowerCase()) {
        delete snap[q];
        hit = true;
      }
    }
    if (hit) this.save();
  }

  /** 全部作废 (deleteAll 之后)。 */
  reset(): void {
    this.snap = {};
  }

  exec(raw: SqlStorage["exec"], query: string, binds: unknown[]): SqlStorageCursor<Record<string, SqlStorageValue>> {
    const p = PRAGMA.exec(query);
    if (p && /^\s*select\b/i.test(query)) {
      const t = p[1] ?? (typeof binds[0] === "string" ? binds[0] : null);
      if (t) {
        const key = `${query}\u0001${JSON.stringify(binds)}`;
        const snap = this.load();
        const hit = snap[key];
        if (hit) return cursorOf(hit.rows);
        const rows = raw.call(this.sql, query, ...(binds as SqlStorageValue[])).toArray() as Record<string, unknown>[];
        snap[key] = { t, rows };
        this.save();
        return cursorOf(rows);
      }
    }
    const d = DDL.exec(query);
    if (!d) return raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
    const t = d[2]!;
    // CREATE TABLE IF NOT EXISTS 在表已存在时读写都是 0, 只有真建出表 (写了行) 才作废; 删表, 改表先作废再执行
    if (d[1]!.toUpperCase().startsWith("CREATE")) {
      const cur = raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
      if (cur.rowsWritten > 0) this.forget(t);
      return cur;
    }
    this.forget(t);
    const to = RENAME.exec(query)?.[1];
    if (to) this.forget(to);
    return raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
  }
}

/** 包一层存储: sql.exec 经 SchemaVer, deleteAll 后作废缓存; 其余原样。 */
export function schemaVer(storage: DurableObjectStorage): DurableObjectStorage {
  const raw = storage.sql;
  const ver = new SchemaVer(raw);
  const sql = new Proxy(raw, {
    get(t, p) {
      const v = Reflect.get(t, p, t) as unknown;
      if (p === "exec") return (query: string, ...binds: unknown[]) => ver.exec(v as SqlStorage["exec"], query, binds);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
  return new Proxy(storage, {
    get(t, p) {
      if (p === "sql") return sql;
      const v = Reflect.get(t, p, t) as unknown;
      if (typeof v !== "function") return v;
      const fn = (v as (...a: unknown[]) => unknown).bind(t);
      if (p === "deleteAll") return async (...a: unknown[]) => (ver.reset(), await fn(...a), ver.reset());
      return fn;
    },
  });
}
