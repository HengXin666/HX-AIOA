import { type CfPluginUse, type CfSeen, type CfSeenEntry, type CfSqlGap, type CfSqlHour, type CfSqlRestores, type CfSqlReport, type CfSqlRow, PLUGIN_WRITE_QUOTA } from "@hx-aioa/protocol";
import { REST, SEP, addTo, intoHour, rowKey, smallest, weight } from "./sql-meter-hours";
// SQL 计量 (#169): 按 "入口 + 语句" 累计 DO SQLite 的行读写, 对上 CF 账单的 rowsRead / rowsWritten。
// 每个入口跑完累计进当天那份并写边缘缓存 (DO 休眠回收后接着记, 不占写入额度);
// 离上次落库超过 persistMs 就在入口结束时落一次库 (#1165: 原来只有 cron 每 30 分钟落, 两次之间被回收的唤醒全丢)。
// 每天 (UTC) 换一份, 前一天留一份。边缘缓存键带实例名, 主 Hub, 子号 Hub, HxoaWatcher 各记各的。
const KEY_DAY = "sql_meter";
const KEY_PREV = "sql_meter_prev";
// 跨天入口记录 (#1193): 换天时把前一天的入口次数并进来, 一天一次写; upto 防同一天并两遍
const KEY_SEEN = "sql_meter_seen";
type SeenSaved = CfSeen & { upto: string };
const DAY_MS = 86_400_000;
const MAX_ROWS = 400;
const STMT_MAX = 160;
const OTHER = "其他";
// #1387: byEntry 最多这么多个入口, 再多并进其他; gaps 留最近 48 段; otherByEntry 前 20
const ENTRY_MAX = 1000;
const GAPS_KEEP = 48;
const OTHER_TOP = 20;
// 两份同一天的谁新: 先看并入时间, 老数据只有 putAt
const stamp = (s: Saved) => s.at ?? s.putAt ?? 0;
// 单次事件读超过这么多行打一条日志, Workers Logs 里能按入口查
const LOUD_READ = 5_000;

export const ENTRY_INIT = "init";
const ENTRY_METER = "meter";

type Acc = { n: number; r: number; w: number };
// n: 执行次数 (KV 为调用次数), r / w: 读写行数
export type SqlMeterRow = CfSqlRow;
export type SqlMeterHour = CfSqlHour;
export type SqlMeterReport = CfSqlReport;
// putAt: 上次落库的时间, 跟着边缘缓存走, 新唤醒也知道多久没落库了
// #1387: at 上次并入的时间; byEntry 按入口准确合计; restores 从哪接上的; gaps 从库里接上时丢的时段
export type Saved = { day: string; since: number; wakes: number; entries: Record<string, number>; rows: SqlMeterRow[]; ms?: Record<string, number>; putAt?: number; hours?: Record<string, CfSqlHour>; at?: number; byEntry?: Record<string, Acc>; restores?: CfSqlRestores; gaps?: CfSqlGap[] };
/** 边缘缓存 (测试可换)。 */
export type MeterEdge = { get(url: string): Promise<Saved | null>; put(url: string, s: Saved): Promise<void> };
// 主 Hub 每 20 分钟最多落一次 (加 cron 一天不超过 72 行写, 基线 48 的 1.5 倍)
export const PERSIST_MS = 20 * 60_000;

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

const meters = new WeakMap<object, SqlMeter>();

/** 计量过的存储是哪个计量包的 (#1191): 插件宿主拿它给每个插件包一层带插件名的存储。 */
export function meterOf(storage: object): SqlMeter | undefined {
  return meters.get(storage);
}

/** 入口记录并上一天的次数: 次数加, 最后一天取新的 (#1193)。不改入参。 */
export function seenWith(base: Record<string, CfSeenEntry>, day: string, entries: Record<string, number>): Record<string, CfSeenEntry> {
  const out: Record<string, CfSeenEntry> = { ...base };
  for (const [k, n] of Object.entries(entries)) {
    if (!n) continue;
    const o = out[k];
    out[k] = { last: o && o.last > day ? o.last : day, n: (o?.n ?? 0) + n };
  }
  return out;
}

/** 几个实例的入口记录并成一份: 实例名前缀同 mergeReports, since 取最早。 */
export function mergeSeen(parts: { name: string; seen?: CfSeen }[], tag: (name: string, k: string) => string): CfSeen | undefined {
  const have = parts.filter((p) => p.seen);
  if (!have.length) return undefined;
  const entries: Record<string, CfSeenEntry> = {};
  for (const p of have) for (const [k, v] of Object.entries(p.seen!.entries)) entries[p.name ? tag(p.name, k) : k] = v;
  return { since: have.map((p) => p.seen!.since).sort()[0]!, entries };
}

/** 按插件合计 (#1191): 带 plugin 的行加起来, 写行超每日配额的标 over (先只记不拦)。 */
export function pluginUse(rows: SqlMeterRow[], quota = PLUGIN_WRITE_QUOTA): CfPluginUse[] {
  const m = new Map<string, CfPluginUse>();
  for (const r of rows) {
    if (!r.plugin) continue;
    const u = m.get(r.plugin) ?? { id: r.plugin, n: 0, r: 0, w: 0, quota, over: false };
    u.n += r.n;
    u.r += r.r;
    u.w += r.w;
    u.over = u.w > quota;
    m.set(r.plugin, u);
  }
  return [...m.values()].sort((a, b) => b.r - a.r || b.w - a.w);
}

export class SqlMeter {
  private entry = ENTRY_INIT;
  // 插件标记 (#1191): plugin 是整个入口的 (插件路由), scoped 是一次调用的 (插件 ctx.sql / ctx.storage)
  private plugin = "";
  private scoped = "";
  private readonly tagged_ = new Map<string, DurableObjectStorage>();
  private readonly acc = new Map<string, Acc>();
  private readonly hits = new Map<string, number>();
  private readonly ms = new Map<string, number>();
  private edgeUrl = EDGE_URL;
  private readonly seen = new WeakMap<object, { r: number; w: number; key: string }>();
  private wakes = 1;
  private eventRead = 0;
  private storage: DurableObjectStorage | null = null;
  private day: Saved | null = null;
  // 包过的存储, wrap 之后可用
  store!: DurableObjectStorage;

  /** persistMs: 离上次落库多久后入口结束时再落一次。 */
  constructor(
    private readonly persistMs = PERSIST_MS,
    private readonly edge: MeterEdge = { get: edgeGet, put: edgePut },
  ) {}

  /** 当前入口名 (relabel 之后的)。 */
  current(): string {
    return this.entry;
  }

  /** 入口用掉的墙钟毫秒 (含等 I/O), 记到当前入口名下。 */
  took(ms: number): void {
    if (ms > 0) this.ms.set(this.entry, (this.ms.get(this.entry) ?? 0) + ms);
  }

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
    this.plugin = "";
    this.eventRead = 0;
    this.hits.set(entry, (this.hits.get(entry) ?? 0) + 1);
  }

  /** 这个入口归哪个插件 (插件路由匹配后调)。 */
  tag(plugin: string): void {
    this.plugin = plugin;
  }

  /** 当前语句的键: 入口 + 语句 + 插件。 */
  private key(stmt: string): string {
    return rowKey(this.entry, stmt, this.scoped || this.plugin);
  }

  private add(key: string, n: number, r: number, w: number): void {
    const k = this.acc.has(key) || this.acc.size < MAX_ROWS ? key : `${this.entry}${SEP}${OTHER}`;
    const a = this.acc.get(k) ?? { n: 0, r: 0, w: 0 };
    a.n += n;
    a.r += r;
    a.w += w;
    this.acc.set(k, a);
    this.eventRead += r;
  }

  /** 计量自己的存储读写 (#1387): 记在 meter 入口下, 下次并入时进合计 (CF 一样计费)。 */
  private selfIO(stmt: string, r: number, w: number): void {
    if (!this.storage) return;
    const k = rowKey(ENTRY_METER, stmt);
    const a = this.acc.get(k) ?? { n: 0, r: 0, w: 0 };
    a.n += 1;
    a.r += r;
    a.w += w;
    this.acc.set(k, a);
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
            return meter.wrapCursor(cur, meter.key(stmtKey(query)));
          };
        }
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    });
  }

  /** 包一层存储: sql 逐语句计行数; KV 接口按键数估 (SQLite 后端一个键一行)。 */
  wrap(storage: DurableObjectStorage, instance = ""): DurableObjectStorage {
    this.storage = storage;
    // 主 Hub 沿用原来的键 (部署时接上当天的累计), 其他实例各用自己的
    if (instance) this.edgeUrl = `${EDGE_URL}/${encodeURIComponent(instance)}`;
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
        if (p === "get") return (k: unknown, ...rest: unknown[]) => (meter.add(meter.key(`kv.get ${keyName(k)}`), 1, count(k), 0), fn(k, ...rest));
        if (p === "put") return (k: unknown, ...rest: unknown[]) => (meter.add(meter.key(`kv.put ${keyName(k)}`), 1, 0, count(k)), fn(k, ...rest));
        if (p === "delete") return (k: unknown, ...rest: unknown[]) => (meter.add(meter.key(`kv.delete ${keyName(k)}`), 1, 0, count(k)), fn(k, ...rest));
        // #1387: 闹钟与清库也计: CF 每次 setAlarm 计 1 行写; deleteAll 按删的行数计写, 但行数不知道 (删号极少), 只记次数
        if (p === "setAlarm") return (...args: unknown[]) => (meter.add(meter.key("alarm.set"), 1, 0, 1), fn(...args));
        if (p === "deleteAlarm") return (...args: unknown[]) => (meter.add(meter.key("alarm.delete"), 1, 0, 0), fn(...args));
        if (p === "getAlarm") return (...args: unknown[]) => (meter.add(meter.key("alarm.get"), 1, 0, 0), fn(...args));
        if (p === "deleteAll") return (...args: unknown[]) => (meter.add(meter.key("kv.deleteAll"), 1, 0, 0), fn(...args));
        if (p === "list") {
          return async (...args: unknown[]) => {
            const m = (await fn(...args)) as Map<string, unknown>;
            meter.add(meter.key("kv.list"), 1, m.size, 0);
            return m;
          };
        }
        return fn;
      },
    });
    meters.set(this.store, this);
    return this.store;
  }

  /**
   * 给一个插件的存储 (#1191): sql 与 KV 都照常走计量, 每次调用记在这个插件名下。
   * exec 是同步的, 键在调用当时就定了, 所以在调用前后切 scoped 不受别的请求交错影响。
   */
  tagged(plugin: string): DurableObjectStorage {
    const hit = this.tagged_.get(plugin);
    if (hit) return hit;
    const meter = this;
    const inside = <T>(fn: () => T): T => {
      const prev = meter.scoped;
      meter.scoped = plugin;
      try {
        return fn();
      } finally {
        meter.scoped = prev;
      }
    };
    const proxied = (target: object) =>
      new Proxy(target, {
        get(t, p) {
          const v = Reflect.get(t, p, t) as unknown;
          if (p === "sql") return proxied(v as object);
          if (typeof v !== "function") return v;
          return (...args: unknown[]) => inside(() => (v as (...a: unknown[]) => unknown).apply(t, args));
        },
      });
    const out = proxied(this.store) as DurableObjectStorage;
    this.tagged_.set(plugin, out);
    return out;
  }

  /** 一个入口跑完: 读得太多打日志; 累计并进当天那份, 写边缘缓存 (不占 DO 写入额度)。 */
  async leave(now = Date.now()): Promise<void> {
    if (this.eventRead >= LOUD_READ) console.log("SQL 计量: 单次读行偏多", this.entry, this.eventRead);
    if (!this.acc.size && !this.hits.size && !this.ms.size) return;
    const saved = await this.merged(now);
    // 先落库再写边缘缓存 (#1342): putAt 跟着缓存走, 旧顺序缓存里是上次的 putAt, DO 被回收后误判超期再落一次
    if (now - (saved.putAt ?? 0) >= this.persistMs) await this.put(saved, now);
    await this.save(saved);
  }

  private async put(saved: Saved, now: number): Promise<void> {
    saved.putAt = now;
    this.selfIO(`kv.put ${KEY_DAY}`, 0, 1);
    await this.storage?.put(KEY_DAY, saved);
  }

  private snapshot(): SqlMeterRow[] {
    return [...this.acc].map(([k, a]) => {
      const [entry = "", stmt = "", plugin = ""] = k.split(SEP);
      return { entry, stmt, n: a.n, r: a.r, w: a.w, ...(plugin ? { plugin } : {}) };
    });
  }

  // 当天那份: 内存 > 边缘缓存 (DO 被回收后接着记) > 库里 (每 20 分钟最多落一次); 换天时旧的留作前一天
  private async state(now: number): Promise<Saved> {
    const day = dayOf(now);
    if (this.day?.day === day) return this.day;
    const fresh: Saved = { day, since: now, wakes: 0, entries: {}, rows: [], restores: { edge: 0, store: 0, fresh: 1 } };
    let cur: Saved | null = null;
    // 内存里是昨天的: 直接换天, 不多读
    let old: Saved | null = this.day;
    if (!this.day) {
      const edge = await this.edge.get(this.edgeUrl).catch(() => null);
      if (edge?.day === day) cur = restored(edge, "edge");
      else {
        const store = (await this.storage?.get<Saved>(KEY_DAY)) ?? null;
        this.selfIO(`kv.get ${KEY_DAY}`, 1, 0);
        if (store?.day === day) {
          // #1387: 边缘缓存没接上 (过期或旧的), 从库里接: 上次并入到现在这段丢了
          cur = restored(store, "store");
          cur.gaps = gapsWith(cur.gaps ?? [], { from: stamp(store) || store.since, to: now });
        } else old = newer([edge, store].filter((x): x is Saved => !!x && x.day < day));
      }
    }
    if (!cur && old) {
      // 先并 (第一次并时还读得到更早那天的 KEY_PREV), 再换前一天
      await this.fold(old).catch((e: unknown) => console.error("入口跨天记录失败:", e));
      await this.putPrev(old);
      // 小时桶跨天留着 (#1342): 0 点检查点要看前几小时的增量, 换天不清
      if (old.hours) fresh.hours = old.hours;
    }
    this.day = cur ?? fresh;
    return this.day;
  }

  /** 写前一天 (#1387): 库里已有同一天且不旧的就不写, 免得旧的边缘缓存顶掉。 */
  private async putPrev(old: Saved): Promise<void> {
    const have = (await this.storage?.get<Saved>(KEY_PREV)) ?? null;
    this.selfIO(`kv.get ${KEY_PREV}`, 1, 0);
    if (have && have.day === old.day && stamp(have) >= stamp(old)) return;
    this.selfIO(`kv.put ${KEY_PREV}`, 0, 1);
    await this.storage?.put(KEY_PREV, old);
  }

  /** 换天: 前一天的入口并进跨天记录 (#1193), 一天一次写。 */
  private async fold(day: Saved): Promise<void> {
    const got = (await this.storage?.get<SeenSaved>(KEY_SEEN)) ?? null;
    this.selfIO(`kv.get ${KEY_SEEN}`, 1, 0);
    const seen = got ?? (await this.seed());
    if (seen.upto >= day.day) return;
    seen.since ||= day.day;
    seen.entries = seenWith(seen.entries, day.day, day.entries);
    seen.upto = day.day;
    this.selfIO(`kv.put ${KEY_SEEN}`, 0, 1);
    await this.storage?.put(KEY_SEEN, seen);
  }

  private async merged(now: number): Promise<Saved> {
    const prev = this.entry;
    this.entry = ENTRY_METER;
    const saved = await this.state(now);
    this.entry = prev;
    const map = new Map(saved.rows.map((r) => [rowKey(r.entry, r.stmt, r.plugin), r]));
    const snapRows = this.snapshot();
    for (const r of snapRows) {
      const k = rowKey(r.entry, r.stmt, r.plugin);
      const o = map.get(k);
      if (o) {
        o.n += r.n;
        o.r += r.r;
        o.w += r.w;
      } else if (map.size < MAX_ROWS * 2) map.set(k, r);
      else {
        // 满了 (#1165 起并进 "其他 | 其他"): 新来的比最小的一行大就顶掉它 (#1281), 大头不会因为来得晚被并进其他
        const min = smallest(map);
        if (min && weight(r) > weight(min[1])) {
          map.delete(min[0]);
          map.set(k, r);
          addTo(map, min[1]);
        } else addTo(map, r);
      }
    }
    saved.rows = [...map.values()];
    // #1387: 按入口准确合计, 不受语句行封顶
    saved.byEntry ??= {};
    for (const r of snapRows) {
      const e = saved.byEntry[r.entry] || Object.keys(saved.byEntry).length < ENTRY_MAX ? r.entry : OTHER;
      const b = (saved.byEntry[e] ??= { n: 0, r: 0, w: 0 });
      b.n += r.n;
      b.r += r.r;
      b.w += r.w;
    }
    saved.at = now;
    saved.hours = intoHour(saved.hours ?? {}, snapRows, this.hits, this.wakes, now);
    saved.wakes += this.wakes;
    for (const [e, n] of this.hits) saved.entries[e] = (saved.entries[e] ?? 0) + n;
    if (this.ms.size) {
      saved.ms ??= {};
      for (const [e, n] of this.ms) saved.ms[e] = (saved.ms[e] ?? 0) + n;
    }
    this.acc.clear();
    this.hits.clear();
    this.ms.clear();
    this.wakes = 0;
    return saved;
  }

  private async save(saved: Saved): Promise<void> {
    await this.edge.put(this.edgeUrl, saved).catch(() => undefined);
  }

  /** cron 每 30 分钟调一次: 离上次落库超过 persistMs 才落 (入口结束时已落过就不重复写)。 */
  async persist(now = Date.now()): Promise<void> {
    const saved = await this.merged(now);
    if (now - (saved.putAt ?? 0) >= this.persistMs) await this.put(saved, now);
    await this.save(saved);
  }

  /** 还没有跨天记录时从前一天那份起头 (上线当天就有两天的数)。 */
  private async seed(): Promise<SeenSaved> {
    const prev = (await this.storage?.get<Saved>(KEY_PREV)) ?? null;
    this.selfIO(`kv.get ${KEY_PREV}`, 1, 0);
    return prev ? { since: prev.day, upto: prev.day, entries: seenWith({}, prev.day, prev.entries) } : { since: "", upto: "", entries: {} };
  }

  /** 跨天入口记录加上当天还没并进去的 (#1193)。 */
  private async seenNow(today: Saved | null): Promise<CfSeen> {
    const got = (await this.storage?.get<SeenSaved>(KEY_SEEN)) ?? null;
    this.selfIO(`kv.get ${KEY_SEEN}`, 1, 0);
    const s = got ?? (await this.seed());
    const base = s?.entries ?? {};
    const day = today?.day ?? "";
    return { since: s?.since || day, entries: today && day > (s?.upto ?? "") ? seenWith(base, day, today.entries) : { ...base } };
  }

  /** 报表: 当天累计, 按读行数从大到小; prev 取前一天。 */
  async report(now = Date.now(), prev = false): Promise<SqlMeterReport> {
    let saved: Saved | null;
    if (prev) {
      saved = (await this.storage?.get<Saved>(KEY_PREV)) ?? null;
      this.selfIO(`kv.get ${KEY_PREV}`, 1, 0);
      // 跨天后第一个入口就是查 prev 时, 前一天还没折叠进 KEY_PREV (#1344): 先走一次 state 折叠再读, 免得拿到前天的
      if (saved?.day !== dayOf(now - DAY_MS)) {
        await this.state(now);
        saved = (await this.storage?.get<Saved>(KEY_PREV)) ?? saved;
        this.selfIO(`kv.get ${KEY_PREV}`, 1, 0);
      }
    }
    else {
      saved = await this.merged(now);
      await this.save(saved);
    }
    const rows = [...(saved?.rows ?? [])].sort((a, b) => b.r - a.r || b.w - a.w);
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
      ms: saved?.ms ?? {},
      plugins: pluginUse(rows),
      hours: Object.values(saved?.hours ?? {}).sort((a, b) => a.at - b.at),
      ...(saved?.byEntry ? { byEntry: saved.byEntry, otherByEntry: otherByEntry(saved.byEntry, rows) } : {}),
      ...(saved?.restores ? { restores: saved.restores } : {}),
      ...(saved?.gaps ? { gaps: saved.gaps } : {}),
      ...(prev ? {} : { seen: await this.seenNow(saved) }),
    };
  }
}

/** 接上的那份记一次来源 (#1387)。 */
function restored(s: Saved, from: "edge" | "store"): Saved {
  const r = s.restores ?? { edge: 0, store: 0, fresh: 0 };
  s.restores = { ...r, [from]: r[from] + 1 };
  return s;
}

/** 丢段并进去: 跟上一段重叠就接上, 只留最近 GAPS_KEEP 段。 */
export function gapsWith(gaps: CfSqlGap[], g: CfSqlGap): CfSqlGap[] {
  const out = [...gaps];
  const last = out.at(-1);
  if (last && g.from <= last.to) last.to = Math.max(last.to, g.to);
  else out.push(g);
  return out.slice(-GAPS_KEEP);
}

/** 前一天候选里最新的: 先比日子, 再比并入时间。 */
function newer(xs: Saved[]): Saved | null {
  return xs.sort((a, b) => (a.day === b.day ? stamp(b) - stamp(a) : a.day < b.day ? 1 : -1))[0] ?? null;
}

/** 其他 | 其他 按入口拆 (#1387): byEntry 减去该入口已列出的语句行, 只留正的, 前 OTHER_TOP。 */
export function otherByEntry(byEntry: Record<string, Acc>, rows: SqlMeterRow[]): { entry: string; r: number; w: number }[] {
  const listed = new Map<string, Acc>();
  for (const x of rows) {
    const a = listed.get(x.entry) ?? { n: 0, r: 0, w: 0 };
    a.r += x.r;
    a.w += x.w;
    listed.set(x.entry, a);
  }
  return Object.entries(byEntry)
    .filter(([e]) => e !== OTHER)
    .map(([entry, b]) => ({ entry, r: Math.max(0, b.r - (listed.get(entry)?.r ?? 0)), w: Math.max(0, b.w - (listed.get(entry)?.w ?? 0)) }))
    .filter((x) => x.r > 0 || x.w > 0)
    .sort((a, b) => b.r + b.w - (a.r + a.w))
    .slice(0, OTHER_TOP);
}

const EDGE_URL = "https://sql-meter.aioa.internal/day";

function edge(): Cache | null {
  // 单元测试 (node) 里没有 caches
  return typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default;
}

async function edgeGet(url: string): Promise<Saved | null> {
  const res = await edge()?.match(url).catch(() => undefined);
  return res ? ((await res.json()) as Saved) : null;
}

async function edgePut(url: string, saved: Saved): Promise<void> {
  const res = new Response(JSON.stringify(saved), { headers: { "content-type": "application/json", "cache-control": `max-age=${DAY_MS / 1000}` } });
  await edge()?.put(url, res);
}

/** 长连接帧的入口名: 取帧里的 t, 不整帧解析。 */
export function frameKey(data: string | ArrayBuffer): string {
  if (typeof data !== "string") return "ws binary";
  return `ws ${/"t"\s*:\s*"([\w.-]{1,32})"/.exec(data)?.[1] ?? "?"}`;
}

type Fn = (...args: never[]) => unknown;
type Hosted = { meter: SqlMeter };

// 关闭码分桶 (#1165): 1000 正常, 1001 走开 (部署, 关页), 1006 异常断开, 4xxx 本服务自定的
const closeKey = (code: unknown) => `ws close ${typeof code === "number" ? code : "?"}`;
// kick / wipe 也是 RPC 入口 (#1344): 不套计量时它们唤醒的 init 读写会记到上一个入口名下, wipe 的 deleteAll 行数仍不计 (删号极少, 见 cf-baseline 计量覆盖段)
const HUB_METHODS = ["fetch", "webSocketMessage", "webSocketClose", "webSocketError", "alarm", "halfHourly", "hxoaWatch", "fileDone", "fileSweep", "mailIn", "mailPrune", "meterReport", "kick", "wipe"];

/** 给 DO 的入口方法套计量: 每次调用先标入口, 跑完记墙钟耗时并按需落库; 落库失败不影响业务。 */
export function meterHub(cls: { prototype: object }, methods: string[] = HUB_METHODS): void {
  const proto = cls.prototype as Record<string, Fn>;
  const label: Record<string, (args: unknown[]) => string> = {
    fetch: ([req]) => {
      const r = req as Request;
      return pathKey(r.method, new URL(r.url).pathname);
    },
    webSocketMessage: ([, data]) => frameKey(data as string | ArrayBuffer),
    webSocketClose: ([, code]) => closeKey(code),
    webSocketError: () => "ws error",
    alarm: () => "alarm",
    halfHourly: () => "cron halfHourly",
  };
  for (const name of methods) {
    const orig = proto[name];
    if (typeof orig !== "function") continue;
    const entry = label[name] ?? (() => `rpc ${name}`);
    proto[name] = async function (this: Hosted, ...args: never[]) {
      this.meter.enter(entry(args));
      const t0 = Date.now();
      try {
        const out = await (orig as (...a: unknown[]) => unknown).apply(this, args);
        if (name === "halfHourly") await this.meter.persist().catch((e: unknown) => console.error("SQL 计量落库失败:", e));
        return out;
      } finally {
        this.meter.took(Date.now() - t0);
        await this.meter.leave().catch((e: unknown) => console.error("SQL 计量落库失败:", e));
      }
    } as Fn;
  }
}
