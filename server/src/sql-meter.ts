// SQL 计量 (#169): 按 "入口 + 语句" 累计 DO SQLite 的行读写, 对上 CF 账单的 rowsRead / rowsWritten。
// 只在内存累加, 每 FLUSH_MS 最多落库一次 (一行写入), 每天 (UTC) 换一份; 前一天留一份。
const KEY_DAY = "sql_meter";
const KEY_PREV = "sql_meter_prev";
const FLUSH_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
const MAX_ROWS = 400;
const STMT_MAX = 160;
const OTHER = "其他";
// 单次事件读超过这么多行打一条日志, Workers Logs 里能按入口查
const LOUD_READ = 5_000;

export const ENTRY_INIT = "init";
const ENTRY_METER = "meter";

type Acc = { n: number; r: number; w: number };
// n: 执行次数 (KV 为调用次数), r / w: 读写行数
export type SqlMeterRow = { entry: string; stmt: string; n: number; r: number; w: number };
export type SqlMeterReport = {
  day: string;
  since: number;
  at: number;
  // 当天 DO 被唤醒 (重新构造) 的次数, 每次都要重跑建表与迁移检查
  wakes: number;
  entries: Record<string, number>;
  rowsRead: number;
  rowsWritten: number;
  rows: SqlMeterRow[];
};
type Saved = { day: string; since: number; wakes: number; entries: Record<string, number>; rows: SqlMeterRow[] };

const dayOf = (ms: number) => new Date(Math.floor(ms / DAY_MS) * DAY_MS).toISOString().slice(0, 10);

/** 语句归一: 合并空白, IN 列表折成一个占位, 截断。 */
export function stmtKey(query: string): string {
  const s = query.replace(/\s+/g, " ").replace(/\(\s*\?(\s*,\s*\?)+\s*\)/g, "(?…)").trim();
  return s.length > STMT_MAX ? `${s.slice(0, STMT_MAX)}…` : s;
}

/** 请求路径归一: 长 id, 数字, 编码过的段换成占位, 免得一条路径一行。 */
export function pathKey(method: string, path: string): string {
  const p = path
    .split("/")
    .map((seg) => (/^\d+$/.test(seg) ? ":n" : seg.includes("%") || seg.length > 24 || /[0-9a-f]{12,}/i.test(seg) ? ":id" : seg))
    .join("/");
  return `${method} ${p}`;
}

type Cursor = SqlStorageCursor<Record<string, SqlStorageValue>>;

export class SqlMeter {
  private entry = ENTRY_INIT;
  private readonly acc = new Map<string, Acc>();
  private readonly hits = new Map<string, number>();
  private readonly seen = new WeakMap<object, { r: number; w: number; key: string }>();
  private wakes = 1;
  private lastFlush = Date.now();
  private eventRead = 0;
  private storage: DurableObjectStorage | null = null;
  // 包过的存储, wrap 之后可用
  store!: DurableObjectStorage;

  /** 入口中途改名 (路由匹配后换成路由模板, 闹钟逐个任务), 次数随之挪过去。 */
  relabel(entry: string): void {
    const n = this.hits.get(this.entry) ?? 0;
    if (n > 1) this.hits.set(this.entry, n - 1);
    else this.hits.delete(this.entry);
    this.entry = entry;
    this.hits.set(entry, (this.hits.get(entry) ?? 0) + 1);
  }

  /** 进入一个入口 (请求路由, 长连接帧, 闹钟, RPC); 之后的读写记到它名下。 */
  enter(entry: string): void {
    this.entry = entry;
    this.eventRead = 0;
    this.hits.set(entry, (this.hits.get(entry) ?? 0) + 1);
  }

  private add(key: string, n: number, r: number, w: number): void {
    const k = this.acc.has(key) || this.acc.size < MAX_ROWS ? key : `${this.entry}\u0001${OTHER}`;
    const a = this.acc.get(k) ?? { n: 0, r: 0, w: 0 };
    a.n += n;
    a.r += r;
    a.w += w;
    this.acc.set(k, a);
    this.eventRead += r;
  }

  private tally(cur: object): void {
    const s = this.seen.get(cur);
    if (!s) return;
    const c = cur as unknown as { rowsRead: number; rowsWritten: number };
    const r = c.rowsRead - s.r;
    const w = c.rowsWritten - s.w;
    if (r || w) this.add(s.key, 0, r, w);
    s.r = c.rowsRead;
    s.w = c.rowsWritten;
  }

  private wrapCursor(cur: Cursor, key: string): Cursor {
    this.seen.set(cur, { r: 0, w: 0, key });
    this.add(key, 1, 0, 0);
    this.tally(cur);
    const meter = this;
    const proxy: Cursor = new Proxy(cur, {
      get(t, p) {
        const v = Reflect.get(t, p, t) as unknown;
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          const out = (v as (...a: unknown[]) => unknown).apply(t, args);
          // [Symbol.iterator] 返回游标自己: 换成代理, for...of 逐行取时也记
          if (out === t) return proxy;
          // raw() 返回另一个迭代器, 同样逐行记
          if (out && typeof out === "object" && "next" in out) {
            const it = out as Iterator<unknown>;
            return { next: () => ((r) => (meter.tally(t), r))(it.next()), [Symbol.iterator]() { return this; } };
          }
          meter.tally(t);
          return out;
        };
      },
    });
    return proxy;
  }

  private sql(sql: SqlStorage): SqlStorage {
    const meter = this;
    return new Proxy(sql, {
      get(t, p) {
        const v = Reflect.get(t, p, t) as unknown;
        if (p === "exec") {
          return (query: string, ...binds: unknown[]) => {
            const cur = (v as (q: string, ...b: unknown[]) => Cursor).call(t, query, ...binds);
            return meter.wrapCursor(cur, `${meter.entry}\u0001${stmtKey(query)}`);
          };
        }
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    });
  }

  /** 包一层存储: sql 逐语句计行数; KV 接口按键数估 (SQLite 后端一个键一行)。 */
  wrap(storage: DurableObjectStorage): DurableObjectStorage {
    this.storage = storage;
    const sql = this.sql(storage.sql);
    const meter = this;
    const keyName = (k: unknown) => (Array.isArray(k) ? `[${k.length}]` : typeof k === "string" ? k : "{…}");
    const count = (k: unknown) => (Array.isArray(k) ? k.length : typeof k === "object" && k ? Object.keys(k).length : 1);
    this.store = new Proxy(storage, {
      get(t, p) {
        if (p === "sql") return sql;
        const v = Reflect.get(t, p, t) as unknown;
        if (typeof v !== "function") return v;
        const fn = (v as (...a: unknown[]) => unknown).bind(t);
        if (p === "get") return (k: unknown, ...rest: unknown[]) => (meter.add(`${meter.entry}\u0001kv.get ${keyName(k)}`, 1, count(k), 0), fn(k, ...rest));
        if (p === "put") return (k: unknown, ...rest: unknown[]) => (meter.add(`${meter.entry}\u0001kv.put ${keyName(k)}`, 1, 0, count(k)), fn(k, ...rest));
        if (p === "delete") return (k: unknown, ...rest: unknown[]) => (meter.add(`${meter.entry}\u0001kv.delete ${keyName(k)}`, 1, 0, count(k)), fn(k, ...rest));
        if (p === "list") {
          return async (...args: unknown[]) => {
            const m = (await fn(...args)) as Map<string, unknown>;
            meter.add(`${meter.entry}\u0001kv.list`, 1, m.size, 0);
            return m;
          };
        }
        return fn;
      },
    });
    return this.store;
  }

  /** 一个入口跑完: 读得太多打日志; 距上次落库够久就落一次。 */
  async leave(now = Date.now()): Promise<void> {
    if (this.eventRead >= LOUD_READ) console.log("SQL 计量: 单次读行偏多", this.entry, this.eventRead);
    if (now - this.lastFlush >= FLUSH_MS) await this.flush(now);
  }

  private snapshot(): SqlMeterRow[] {
    return [...this.acc].map(([k, a]) => {
      const [entry = "", stmt = ""] = k.split("\u0001");
      return { entry, stmt, n: a.n, r: a.r, w: a.w };
    });
  }

  private async load(now: number): Promise<Saved> {
    const day = dayOf(now);
    const st = this.storage!;
    const cur = await st.get<Saved>(KEY_DAY);
    if (cur && cur.day === day) return cur;
    if (cur) await st.put(KEY_PREV, cur);
    return { day, since: now, wakes: 0, entries: {}, rows: [] };
  }

  /** 内存里的累计并进当天那份, 清空内存。 */
  async flush(now = Date.now()): Promise<Saved | null> {
    if (!this.storage) return null;
    const prev = this.entry;
    this.entry = ENTRY_METER;
    const saved = await this.load(now);
    const map = new Map(saved.rows.map((r) => [`${r.entry}\u0001${r.stmt}`, r]));
    for (const r of this.snapshot()) {
      const k = `${r.entry}\u0001${r.stmt}`;
      const o = map.get(k);
      if (o) {
        o.n += r.n;
        o.r += r.r;
        o.w += r.w;
      } else if (map.size < MAX_ROWS * 2) map.set(k, r);
    }
    saved.rows = [...map.values()];
    saved.wakes += this.wakes;
    for (const [e, n] of this.hits) saved.entries[e] = (saved.entries[e] ?? 0) + n;
    this.acc.clear();
    this.hits.clear();
    this.wakes = 0;
    this.lastFlush = now;
    await this.storage.put(KEY_DAY, saved);
    this.entry = prev;
    return saved;
  }

  /** 报表: 落库的加内存里还没落的, 按读行数从大到小。 */
  async report(now = Date.now(), prev = false): Promise<SqlMeterReport> {
    const saved = prev ? ((await this.storage?.get<Saved>(KEY_PREV)) ?? null) : await this.flush(now);
    const rows = (saved?.rows ?? []).sort((a, b) => b.r - a.r || b.w - a.w);
    const sum = (k: "r" | "w") => rows.reduce((n, r) => n + r[k], 0);
    return {
      day: saved?.day ?? dayOf(now),
      since: saved?.since ?? now,
      at: now,
      wakes: saved?.wakes ?? 0,
      entries: saved?.entries ?? {},
      rowsRead: sum("r"),
      rowsWritten: sum("w"),
      rows,
    };
  }
}

/** 长连接帧的入口名: 取帧里的 t, 不整帧解析。 */
export function frameKey(data: string | ArrayBuffer): string {
  if (typeof data !== "string") return "ws binary";
  return `ws ${/"t"\s*:\s*"([\w.-]{1,32})"/.exec(data)?.[1] ?? "?"}`;
}

type Fn = (...args: never[]) => unknown;
type Hosted = { meter: SqlMeter };

/** 给 Hub 的入口方法套计量: 每次调用先标入口, 跑完按需落库; 落库失败不影响业务。 */
export function meterHub(cls: { prototype: object }): void {
  const proto = cls.prototype as Record<string, Fn>;
  const label: Record<string, (args: unknown[]) => string> = {
    fetch: ([req]) => {
      const r = req as Request;
      return pathKey(r.method, new URL(r.url).pathname);
    },
    webSocketMessage: ([, data]) => frameKey(data as string | ArrayBuffer),
    webSocketClose: () => "ws close",
    webSocketError: () => "ws close",
    alarm: () => "alarm",
    halfHourly: () => "cron halfHourly",
  };
  for (const name of ["fetch", "webSocketMessage", "webSocketClose", "webSocketError", "alarm", "halfHourly", "fileDone", "fileSweep", "mailIn", "mailPrune"]) {
    const orig = proto[name];
    if (typeof orig !== "function") continue;
    const entry = label[name] ?? (() => `rpc ${name}`);
    proto[name] = async function (this: Hosted, ...args: never[]) {
      this.meter.enter(entry(args));
      try {
        return await (orig as (...a: unknown[]) => unknown).apply(this, args);
      } finally {
        await this.meter.leave().catch((e: unknown) => console.error("SQL 计量落库失败:", e));
      }
    } as Fn;
  }
}
