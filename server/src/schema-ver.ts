// 判表判列的结果存起来 (#1174): 各 Store 每次唤醒都用 pragma_table_info 看表在不在, 列在不在, 每次读列数那么多行。
// 这里按语句把结果记在内存, 并整份存进 schema_ver 的一行, 新唤醒读这一行就够; 表结构只会被本 DO 的语句改,
// 看到 ALTER TABLE t, DROP TABLE t, 或真建出表 t 的 CREATE TABLE (写了行), 就作废 t 的记录, 下次照常查库。
// 不用人工改版本号: 新代码多出的判列语句第一次照常查库再补进来。
// 稳定结果 (#1401): 一次性标记与只由本 DO 写的小表, 读法写成 stable(), 结果同样记在这一行; 表 t 被本 DO 增删改就作废 t 的这类记录。
// 触发器写的表不能这样读 (触发器里的写这里看不见)。
// 存在性 (#1448): CREATE ... IF NOT EXISTS 与 DROP ... IF EXISTS 执行过一次就记下, 同一条语句以后不进库; 本 DO 真删改该表或索引时作废。
// 换部署不作废存在性 (#1473): 记录按语句原文, 新代码新增或改了的语句自然没记过, 照常进库; 每次部署整批重跑一遍 (每个 DO 一百多条) 正是线上
// 每小时十几次的来源。不经缓存删掉的索引 (手工改库) 缓存不知道: DELETE FROM schema_ver 后下次唤醒整批重跑一次。

// d: 稳定结果 (增删改, 换部署就作废); x: 建删语句的存在性 (i 是索引名, g 是已删; 只有本 DO 的 DDL 作废); 都没有的是判列结果 (只有 DDL 作废)
// m: 只留内存不落库 (init 跑完后带参数的稳定结果查无此行, 如请求里查的还没打的标记: 打上时不用为作废它写一行, 新唤醒重查一行)
type Hit = { t: string; rows: Record<string, unknown>[]; d?: 1; x?: 1; i?: string; g?: 1; m?: 1 };
type Snap = Record<string, Hit>;

const KEY = "pragma";
const PRAGMA = /pragma_table_info\(\s*(?:'([^']+)'|\?)\s*\)/i;
const DDL = /^\s*(CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE|DROP\s+TABLE|ALTER\s+TABLE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?["`[]?(\w+)/i;
const RENAME = /RENAME\s+TO\s+["`[]?(\w+)/i;
// 增删改的目标表; 语句里每一处都算 (WITH ... INSERT, 多条语句), 宁可多作废
const DML = /\b(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+["`[]?(\w+)/gi;
// 只认单条语句; 索引的表名取 ON 后面的
const ENSURE = /^\s*(CREATE)\s+(?:UNIQUE\s+)?(TABLE|INDEX)\s+IF\s+NOT\s+EXISTS\s+["`[]?(\w+)["`\]]?(?:\s+ON\s+["`[]?(\w+))?|^\s*(DROP)\s+(TABLE|INDEX)\s+IF\s+EXISTS\s+["`[]?(\w+)/i;
const DROP_INDEX = /^\s*DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?["`[]?(\w+)/i;
const single = (q: string) => !q.trim().replace(/;\s*$/, "").includes(";");
const READ_ONLY = /^\s*(?:SELECT|PRAGMA|EXPLAIN)\b/i;
const RETURNING = /\bRETURNING\b/i;
const STABLE = Symbol("stable");
const UNSTABLE = Symbol("unstable");
// 按键的稳定结果 (#1886): 记在 "表\u0002键" 名下, 表的增删改不连带作废, 由唯一写它的 Store 写完按键作废; 建删改表照样整表作废
const KEY_SEP = "\u0002";
const SETTLE = Symbol("settle");
const LATE = Symbol("late");
// init 之后真进库的结构变更 (#1751): 建删改表, 索引, 触发器都算; 读 pragma 与记过的跳过不算
const ANY_DDL = /^\s*(?:CREATE|ALTER|DROP)\b/i;
// 只留最近这么多条给单测看, 长寿的实例不越攒越多
const LATE_MAX = 64;
// 这一份记录是哪次部署写的: 换了部署 (含回滚再上线) 就丢掉稳定结果重查一次, 旧版本期间对这些表的改动不会被缓存盖住
const EPOCH = "\u0000epoch";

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
  // 库里那一行现在有的键: 作废的记录不在里面 (只在内存的, 还没落库的) 就不用写库
  private stored = new Set<string>();
  // 库里那一行的原文 (#1898): 存的时候整份序列化一样就不写 (冷唤醒作废后重查回同样结果, 原来照样整行重写)
  private raw: string | undefined;
  // 新查到的结果攒到这一轮同步代码跑完再写一次 (#1416): 换部署后首唤醒原来一条缓存一次写; 作废仍当场写, 不会让旧结果留到下次唤醒
  private pending = false;

  // init 跑完后真执行了的结构变更语句 (#1751): 守门, 单测断言它为空
  readonly late: string[] = [];

  constructor(
    private readonly sql: SqlStorage,
    private readonly epoch = "",
    private readonly entry: () => string = () => "",
  ) {}

  /** 请求路径里真执行结构变更 (#1751): 照常执行, 只记一行日志; 建表建索引应在 Hub 的 init 里第一次跑。 */
  private guard(query: string): void {
    if (this.mode !== "settled" || !ANY_DDL.test(query)) return;
    if (this.late.length < LATE_MAX) this.late.push(query);
    console.error("SQL 计量: 请求里执行了结构变更", this.entry(), query.replace(/\s+/g, " ").slice(0, 160));
  }

  private load(): Snap {
    if (this.snap) return this.snap;
    const v = this.row();
    this.raw = v;
    let snap: Snap = {};
    try {
      if (v) snap = JSON.parse(v) as Snap;
      this.stored = new Set(Object.keys(snap));
    } catch {
      // 坏了就当没有, 重新查
    }
    if (snap[EPOCH]?.rows[0]?.v !== this.epoch) {
      for (const [q, h] of Object.entries(snap)) if (h.d) delete snap[q];
      snap[EPOCH] = { t: "", rows: [{ v: this.epoch }] };
      this.snap = snap;
      this.learned();
    }
    this.snap = snap;
    return snap;
  }

  // 表在时只读这一行; 新库第一次才建表 (#1448: 唤醒不再每次跑一条建表)
  private row(): string | undefined {
    const read = () => this.sql.exec<{ v: string }>("SELECT v FROM schema_ver WHERE k = ?", KEY).toArray()[0]?.v;
    try {
      return read();
    } catch (e) {
      if (!/no such table/i.test(String(e))) throw e;
      this.sql.exec("CREATE TABLE IF NOT EXISTS schema_ver (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
      return read();
    }
  }

  // 新查到的结果何时落库: eager 本轮末写 (默认); hold 是 Hub 唤醒的 init 期间, 攒到 settle 一次写 (换部署首唤醒原来按轮写好几次);
  // settled 是 init 跑完以后, 只留内存, 随下一次本来就要的写 (作废) 一起落库, 实例回收丢了只是下次重查
  private mode: "eager" | "hold" | "settled" = "eager";
  private owed = false;

  hold(): void {
    if (this.mode === "eager") this.mode = "hold";
  }

  settle(): void {
    if (this.mode === "hold" && this.owed && this.snap) this.save();
    this.mode = "settled";
  }

  private learned(): void {
    if (this.mode === "eager") this.fill();
    else this.owed = true;
  }

  private fill(): void {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      if (!this.pending) return;
      this.pending = false;
      if (this.snap) this.save();
    });
  }

  private save(): void {
    this.pending = false;
    this.owed = false;
    const keep = Object.entries(this.snap ?? {}).filter(([, h]) => !h.m);
    this.stored = new Set(keep.map(([q]) => q));
    const v = JSON.stringify(Object.fromEntries(keep.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
    if (v === this.raw) return;
    this.sql.exec("INSERT INTO schema_ver (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", KEY, v);
    this.raw = v;
  }

  /** 表 t 的记录作废 (dataOnly 时只作废稳定结果); 有记录被删才写库。later: 并进这一轮的那次写 (同一轮里重查补回的结果一起写, 一次而不是两次)。 */
  private forget(t: string, dataOnly = false, later = false, keepExist = false): void {
    const snap = this.load();
    let hit = false;
    for (const [q, h] of Object.entries(snap)) {
      const ht = h.t.toLowerCase();
      const tt = t.toLowerCase();
      if ((ht === tt || (!dataOnly && ht.startsWith(tt + KEY_SEP))) && (!dataOnly || h.d) && !(keepExist && h.x)) {
        delete snap[q];
        hit ||= this.stored.has(q);
      }
    }
    if (hit) later ? this.fill() : this.save();
  }

  /** 按键的稳定结果作废 (#1886): 给了键只作废这一个, 没给作废这张表的全部按键结果; 与同一轮重查补回的合成一次写。 */
  unstable(t: string, key?: string): void {
    const snap = this.load();
    const one = (t + KEY_SEP + (key ?? "")).toLowerCase();
    let hit = false;
    for (const [q, h] of Object.entries(snap)) {
      const ht = h.t.toLowerCase();
      if (h.d && (key === undefined ? ht.startsWith((t + KEY_SEP).toLowerCase()) : ht === one)) {
        delete snap[q];
        hit ||= this.stored.has(q);
      }
    }
    if (hit) this.fill();
  }

  /** 表 t 记着 "不在" (判列 0 行) 的结果作废。 */
  private forgetAbsent(t: string): void {
    const snap = this.load();
    let hit = false;
    for (const [q, h] of Object.entries(snap)) {
      if (!h.x && !h.d && !h.rows.length && h.t.toLowerCase() === t.toLowerCase()) {
        delete snap[q];
        hit ||= this.stored.has(q);
      }
    }
    if (hit) this.save();
  }

  /** 索引 i 的存在性记录作废。 */
  private forgetIndex(i: string): void {
    const snap = this.load();
    let hit = false;
    for (const [q, h] of Object.entries(snap)) {
      if (h.i?.toLowerCase() === i.toLowerCase()) {
        delete snap[q];
        hit = true;
      }
    }
    if (hit) this.save();
  }

  /** 第一次跑的建语句: 同名的 "已删" 记录作废 (建出来以后再删要真去删)。 */
  private forgetGone(index: boolean, name: string): void {
    const snap = this.load();
    const n = name.toLowerCase();
    let hit = false;
    for (const [q, h] of Object.entries(snap)) {
      if (h.g && (index ? h.i?.toLowerCase() === n : !h.i && h.t.toLowerCase() === n)) {
        delete snap[q];
        hit = true;
      }
    }
    if (hit) this.save();
  }

  /** 建删语句 (#1448): 记过的直接返回空游标; 没记过的照常执行, 先按它真改了什么作废, 再记下。 */
  private ensure(raw: SqlStorage["exec"], query: string, binds: unknown[], m: RegExpExecArray): SqlStorageCursor<Record<string, SqlStorageValue>> {
    const key = `${query}\u0001${JSON.stringify(binds)}`;
    const snap = this.load();
    if (snap[key]?.x) return cursorOf([]);
    const drop = !!m[5];
    const index = (m[2] ?? m[6])!.toUpperCase() === "INDEX";
    const name = (m[3] ?? m[7])!;
    const t = index ? (m[4] ?? "") : name;
    this.guard(query);
    if (drop) (index ? this.forgetIndex(name) : this.forget(name));
    else this.forgetGone(index, name);
    const cur = raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
    if (!drop && cur.rowsWritten > 0) (index ? this.forgetIndex(name) : this.forget(name));
    // 建表语句第一次进库: 写行数不可靠 (测试库报 0), 记着的 "表不在" 判列结果作废 (#1751); 表本来就在的判列结果照旧有效
    else if (!drop && !index) this.forgetAbsent(name);
    this.load()[key] = { t, rows: [], x: 1, ...(index ? { i: name } : {}), ...(drop ? { g: 1 as const } : {}) };
    // init 之后第一次执行的也落库 (#1751): settled 只留内存时每次冷唤醒都要再进一次库 (ctx_fail_sum 一天 12 次的来源)
    if (this.mode === "settled") this.fill();
    else this.learned();
    return cur;
  }

  /** 全部作废 (deleteAll 之后)。 */
  reset(): void {
    this.snap = {};
    this.stored = new Set();
    this.raw = undefined;
    this.pending = false;
  }

  /** 事务回滚后内存里的记录可能比库新: 丢掉, 下次从库里那行重新读。 */
  reload(): void {
    this.snap = null;
    this.raw = undefined;
    this.pending = false;
  }

  /** 稳定结果: 查过且表 t 之后没被本 DO 增删改过就不再读库。 */
  stable(raw: SqlStorage["exec"], t: string, query: string, binds: unknown[]): Record<string, unknown>[] {
    const key = `${query}\u0001${JSON.stringify(binds)}`;
    const snap = this.load();
    const hit = snap[key];
    if (hit?.d) return hit.rows.map((r) => ({ ...r }));
    const rows = raw.call(this.sql, query, ...(binds as SqlStorageValue[])).toArray() as Record<string, unknown>[];
    if (!rows.length && binds.length && this.mode === "settled") snap[key] = { t, rows, d: 1, m: 1 };
    else {
      snap[key] = { t, rows, d: 1 };
      this.learned();
    }
    return rows.map((r) => ({ ...r }));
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
        this.learned();
        return cursorOf(rows);
      }
    }
    const e = single(query) ? ENSURE.exec(query) : null;
    if (e) return this.ensure(raw, query, binds, e);
    this.guard(query);
    const di = DROP_INDEX.exec(query);
    if (di) {
      this.forgetIndex(di[1]!);
      return raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
    }
    const d = DDL.exec(query);
    if (!d) {
      if (READ_ONLY.test(query)) return raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
      const targets = [...query.matchAll(DML)].map((m) => m[1]!);
      // 单条且不带 RETURNING 的增删改执行完就知道写没写到行: 没写到 (ON CONFLICT DO NOTHING 已有, 删不存在的) 不作废; 写到了按表作废, 与这一轮重查补回的结果合成一次写
      if (targets.length && single(query) && !RETURNING.test(query)) {
        const cur = raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
        if (cur.rowsWritten > 0) for (const t of targets) this.forget(t, true, true);
        return cur;
      }
      for (const t of targets) this.forget(t, true);
      return raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
    }
    const t = d[2]!;
    // CREATE TABLE IF NOT EXISTS 在表已存在时读写都是 0, 只有真建出表 (写了行) 才作废; 删表, 改表先作废再执行
    if (d[1]!.toUpperCase().startsWith("CREATE")) {
      const cur = raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
      if (cur.rowsWritten > 0 || !/\bIF\s+NOT\s+EXISTS\b/i.test(query)) this.forget(t);
      return cur;
    }
    const to = RENAME.exec(query)?.[1];
    // 补列不改表与索引在不在 (#1751): 建表建索引的记录留着, 同一次唤醒里别处再跑那条建表不进库
    this.forget(t, false, false, d[1]!.toUpperCase().startsWith("ALTER") && !to && !/\bDROP\b/i.test(query));
    if (to) this.forget(to);
    return raw.call(this.sql, query, ...(binds as SqlStorageValue[]));
  }
}

/** 包一层存储: sql.exec 经 SchemaVer, deleteAll 后作废缓存; 其余原样。 */
export function schemaVer(storage: DurableObjectStorage, epoch = "", hold = false, entry?: () => string): DurableObjectStorage {
  const raw = storage.sql;
  const ver = new SchemaVer(raw, epoch, entry);
  if (hold) ver.hold();
  const sql = new Proxy(raw, {
    get(t, p) {
      if (p === STABLE) return (table: string, query: string, binds: unknown[]) => ver.stable(t.exec, table, query, binds);
      if (p === UNSTABLE) return (table: string, key?: string) => ver.unstable(table, key);
      if (p === SETTLE) return () => ver.settle();
      if (p === LATE) return ver.late;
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
      if (p === "transactionSync")
        return (body: () => unknown) => {
          try {
            return fn(body);
          } catch (e) {
            ver.reload();
            throw e;
          }
        };
      return fn;
    },
  });
}

type Stable = (table: string, query: string, binds: unknown[]) => Record<string, unknown>[];

/**
 * 读只由本 DO 写的小表或一次性标记 (#1401): 经 schemaVer 包过的存储时结果记进 schema_ver 那一行, 表 table 被本 DO 增删改前再读都是 0 行;
 * 没包过的 (单测的 memSql) 照常查库。table 必须是 query 读的那张表, 且不被触发器写。
 */
export function stable<T = Record<string, SqlStorageValue>>(sql: SqlStorage, table: string, query: string, ...binds: SqlStorageValue[]): T[] {
  const fn = (sql as unknown as Record<symbol, Stable | undefined>)[STABLE];
  return (fn ? fn(table, query, binds) : sql.exec(query, ...binds).toArray()) as T[];
}

/**
 * 按键的稳定结果 (#1886): 同 stable, 但只在 unstableBy(表, 这个键) 时作废, 表上别的键的写不连带重查。
 * 只给唯一写这张表的 Store 用: 它每次写完都要对写到的键调 unstableBy (不知道写了哪些键时不带键, 整表的按键结果作废)。
 */
export function stableBy<T = Record<string, SqlStorageValue>>(sql: SqlStorage, table: string, key: string, query: string, ...binds: SqlStorageValue[]): T[] {
  return stable<T>(sql, table + KEY_SEP + key, query, ...binds);
}

export function unstableBy(sql: SqlStorage, table: string, key?: string): void {
  (sql as unknown as Record<symbol, ((t: string, k?: string) => void) | undefined>)[UNSTABLE]?.(table, key);
}

const call = (storage: DurableObjectStorage, k: symbol) => (storage.sql as unknown as Record<symbol, (() => void) | undefined>)[k]?.();

/** init 跑完 (Hub 的 blockConcurrencyWhile 之后) 调: 攒的一次写掉; 之后新查到的不单独落库, 随下一次作废的写带上。 */
export function settleSchema(storage: DurableObjectStorage): void {
  call(storage, SETTLE);
}

/** init 跑完之后真进库的结构变更语句 (#1751); 没经 schemaVer 包过的存储为空。 */
export function lateDdl(storage: DurableObjectStorage | SqlStorage): readonly string[] {
  const sql = "sql" in storage ? storage.sql : storage;
  return (sql as unknown as Record<symbol, string[] | undefined>)[LATE] ?? [];
}
