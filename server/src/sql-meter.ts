import type { CfSeen, CfSqlHour, CfSqlReport, CfSqlRow } from "@hx-aioa/protocol";
import { EDGE_URL, PERSIST_ROWS, due, edgeFrozen, edgePair, unfrozen, meterCall, stmtKey, type MeterEdge, type Saved, edgeGet, edgePut, gapsWith, newer, otherByEntry, pluginUse, progress, restored, seenWith, stamp } from "./sql-meter-day";
export { PERSIST_ROWS, stmtKey, type MeterEdge, type Saved, gapsWith, mergeSeen, otherByEntry, pathKey, frameKey, pluginUse, seenWith } from "./sql-meter-day";
export { meterHub } from "./sql-meter-hub";
export { pruneBatch } from "./sql-meter-prune";
export { whoOfAttachment } from "./sql-meter-who";
import { TableOwners } from "./sql-meter-owner";
import { Tape, type TapeSink, snapshotOf, tapeIndex } from "./sql-meter-tape";
import { WhoTally } from "./sql-meter-who";
import { KeepTally } from "./sql-meter-keep";
import { SEP, type Span, foldRest, intoActive, intoHour, legacyHour, legacyRows, rowKey, smallest, sumInto, weight } from "./sql-meter-hours";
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
const OTHER = "其他";
// #1387: byEntry 最多这么多个入口, 再多并进其他
const ENTRY_MAX = 1000;
// 单次事件读超过这么多行打一条日志, Workers Logs 里能按入口查
const LOUD_READ = 5_000;

export const ENTRY_INIT = "init";
const ENTRY_METER = "meter";

/** 一次入口调用 (#1406): enter 时发, relabel 改它的名字, 跑完交回 span 记区间。 */
export type EntryCall = { entry: string; t0: number; cold: boolean; who?: string };

type Acc = { n: number; r: number; w: number; ret: number };
// n: 执行次数 (KV 为调用次数), r / w: 读写行数, ret: 返回给调用方的行数 (#1396)
export type SqlMeterRow = CfSqlRow;
export type SqlMeterHour = CfSqlHour;
export type SqlMeterReport = CfSqlReport;
// 主 Hub 每 20 分钟最多落一次 (putAt 见 sql-meter-day) (加 cron 一天不超过 72 行写, 基线 48 的 1.5 倍)
export const PERSIST_MS = 20 * 60_000;

const dayOf = (ms: number) => new Date(Math.floor(ms / DAY_MS) * DAY_MS).toISOString().slice(0, 10);

type Cursor = SqlStorageCursor<Record<string, SqlStorageValue>>;

const meters = new WeakMap<object, SqlMeter>();

/** 计量过的存储是哪个计量包的 (#1191): 插件宿主拿它给每个插件包一层带插件名的存储。 */
export function meterOf(storage: object): SqlMeter | undefined {
  return meters.get(storage);
}

export class SqlMeter {
  private entry = ENTRY_INIT;
  // 插件标记 (#1191): plugin 是整个入口的 (插件路由), scoped 是一次调用的 (插件 ctx.sql / ctx.storage)
  private plugin = "";
  private scoped = "";
  // 按表归插件 (#1442): 表前缀认得出主人时先认表
  readonly owners = new TableOwners();
  // 按 "谁" 分账 (#1519)
  readonly who = new WhoTally();
  private readonly tagged_ = new Map<string, DurableObjectStorage>();
  private readonly acc = new Map<string, Acc>();
  readonly hits = new Map<string, number>(); // 入口次数; Worker 捎来的边缘命中数也记这里 (#2140)
  private readonly ms = new Map<string, number>();
  readonly keep = new KeepTally(); // 续命归因 (#23241)
  private edgeUrl = EDGE_URL;
  private tape: Tape | null = null; // 计量流水 (#1749): 每次并入的增量另写进 WAE, 两格边缘缓存都丢的丢段出报表时按入口补回
  private readonly seen = new WeakMap<object, { r: number; w: number; key: string; who: string }>();
  private wakes = 1;
  // #1406: 实例构造时刻 (冷唤醒的区间从这里算, 含建表与迁移检查), 还没进过入口, 当前调用, 这一批入口区间
  private readonly born = Date.now();
  private cold = true;
  private call: EntryCall | null = null;
  private readonly spans: Span[] = [];
  private eventRead = 0;
  private storage: DurableObjectStorage | null = null;
  private day: Saved | null = null;
  hold = false; // #1528: cron 冷唤醒时边缘缓存读不准 (丢段都落在 :00/:30), 这时不接当天那份, 累计留内存等下一个入口, 报表只读库里那份 (归档下一轮重交)
  // 冷加载单飞, 边缘写排队 (#1396)
  private loading: Promise<Saved> | null = null;
  private writing: Promise<void> = Promise.resolve();
  // 包过的存储, wrap 之后可用
  store!: DurableObjectStorage;

  /** persistMs / persistRows (#1663): 离上次落库多久, 或累计行读写涨多少后, 入口结束时再落一次。 */
  constructor(
    private readonly persistMs = PERSIST_MS,
    private readonly edge: MeterEdge = edgeFrozen(edgePair({ get: edgeGet, put: edgePut }), { get: edgeGet, put: edgePut }),
    private readonly persistRows = PERSIST_ROWS,
  ) {}

  /** 当前入口名 (relabel 之后的)。 */
  current(): string {
    return meterCall()?.entry ?? this.entry;
  }

  /**
   * 一次入口跑完 (#1406): 墙钟毫秒记到这次调用的名字下 (不是 this.entry, 并发时那已经是别的入口了),
   * 区间 [t0, t1] 留到下次并入算小时活跃并集; 冷唤醒的区间从实例构造算起。
   */
  span(call: EntryCall, t1 = Date.now()): void {
    const ms = t1 - call.t0;
    if (ms > 0) this.ms.set(call.entry, (this.ms.get(call.entry) ?? 0) + ms);
    this.who.ms(call, ms);
    this.keep.leave(call.entry, t1, call.t0);
    this.spans.push({ entry: call.entry, t0: call.cold ? Math.min(this.born, call.t0) : call.t0, t1, cold: call.cold });
  }

  /** 入口中途改名 (路由匹配后换成路由模板, 闹钟逐个任务), 次数随之挪过去。 */
  relabel(entry: string): void {
    const n = this.hits.get(this.entry) ?? 0;
    if (n > 1) this.hits.set(this.entry, n - 1);
    else this.hits.delete(this.entry);
    this.entry = entry;
    if (this.call) this.call.entry = entry;
    this.hits.set(entry, (this.hits.get(entry) ?? 0) + 1);
  }

  /** 进入一个入口 (请求路由, 长连接帧, 闹钟, RPC); 之后的读写记到它名下。 */
  enter(entry: string, t0 = Date.now()): EntryCall {
    this.entry = entry;
    [this.plugin, this.eventRead] = ["", 0];
    this.hits.set(entry, (this.hits.get(entry) ?? 0) + 1);
    this.who.enter();
    this.keep.enter(t0);
    this.call = { entry, t0, cold: this.cold };
    this.cold = false;
    return this.call;
  }

  /** 这个入口是谁调的 (鉴权后调, #1519): 外接令牌 ctx:id, Agent key:id, 子号 user:id, 主人 owner。 */
  as(who: string, name?: string): void {
    this.who.as(who, name, this.call);
  }

  /** 这个入口归哪个插件 (插件路由匹配后调)。 */
  tag(plugin: string): void {
    this.plugin = plugin;
  }

  /** 当前语句的键: 入口 + 语句 + 插件。 */
  private key(stmt: string): string {
    return rowKey(this.entry === ENTRY_METER ? ENTRY_METER : (meterCall()?.entry ?? this.entry), stmt, this.owners.of(stmt) || this.scoped || this.plugin);
  }

  private add(key: string, n: number, r: number, w: number, ret = 0, who = this.who.now()): void {
    this.who.add(who, key.slice(0, key.indexOf(SEP)), r, w);
    const k = this.acc.has(key) || this.acc.size < MAX_ROWS ? key : `${key.slice(0, key.indexOf(SEP))}${SEP}${OTHER}`;
    const a = this.acc.get(k) ?? { n: 0, r: 0, w: 0, ret: 0 };
    a.n += n;
    a.r += r;
    a.w += w;
    a.ret += ret;
    this.acc.set(k, a);
    this.eventRead += r;
  }

  /** 计量自己的存储读写 (#1387): 记在 meter 入口下, 下次并入时进合计 (CF 一样计费)。 */
  private selfIO(stmt: string, r: number, w: number): void {
    if (!this.storage) return;
    const k = rowKey(ENTRY_METER, stmt);
    this.who.add("", ENTRY_METER, r, w);
    const a = this.acc.get(k) ?? { n: 0, r: 0, w: 0, ret: 0 };
    a.n += 1;
    a.r += r;
    a.w += w;
    a.ret += r;
    this.acc.set(k, a);
  }

  private tally(cur: object): void {
    const s = this.seen.get(cur);
    if (!s) return;
    const c = cur as unknown as { rowsRead: number; rowsWritten: number };
    const r = c.rowsRead - s.r;
    const w = c.rowsWritten - s.w;
    if (r || w) this.add(s.key, 0, r, w, 0, s.who);
    s.r = c.rowsRead;
    s.w = c.rowsWritten;
  }

  private wrapCursor(cur: Cursor, key: string): Cursor {
    this.seen.set(cur, { r: 0, w: 0, key, who: this.who.now() });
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
          // 返回给调用方的行数 (#1396): 和游标读行数比, 看扫描多读了多少
          const got = p === "toArray" && Array.isArray(out) ? out.length : p === "one" ? 1 : p === "next" && !(out as IteratorResult<unknown>)?.done ? 1 : 0;
          if (got) meter.add(key, 0, 0, 0, got);
          // raw() 返回另一个迭代器, 同样逐行记
          if (out && typeof out === "object" && "next" in out) {
            const it = out as Iterator<unknown>;
            return { next: () => ((r) => (meter.tally(t), r.done || meter.add(key, 0, 0, 0, 1), r))(it.next()), [Symbol.iterator]() { return this; } };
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

  /** 包一层存储: sql 逐语句计行数; KV 接口按键数估 (SQLite 后端一个键一行); tape 为 WAE 绑定时记计量流水 (#1749)。 */
  wrap(storage: DurableObjectStorage, instance = "", tape?: TapeSink): DurableObjectStorage {
    this.storage = storage;
    this.tape = tape ? new Tape(tape, tapeIndex(instance)) : null;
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
        if (p === "get") return (k: unknown, ...rest: unknown[]) => (meter.add(meter.key(`kv.get ${keyName(k)}`), 1, count(k), 0, count(k)), fn(k, ...rest));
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
            meter.add(meter.key("kv.list"), 1, m.size, 0, m.size);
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
    if ((!this.acc.size && !this.hits.size && !this.ms.size && !this.spans.length) || (this.hold && !this.day)) return;
    const saved = await this.merged(now);
    // 先落库再写边缘缓存 (#1342): putAt 跟着缓存走, 旧顺序缓存里是上次的 putAt, DO 被回收后误判超期再落一次
    if (due(saved, now, this.persistMs, this.persistRows)) await this.put(saved, now);
    else this.tape?.maybe();
    await this.save(saved);
  }

  private async put(saved: Saved, now: number): Promise<void> {
    this.tape?.flush(); // #1749: 落库前写掉流水, 流水时刻都不晚于库里那份的 at, 补回丢段时不重复算
    Object.assign(saved, { putAt: now, putP: progress(saved) });
    this.selfIO(`kv.put ${KEY_DAY}`, 0, 1);
    await this.storage?.put(KEY_DAY, saved);
  }

  // 当天那份: 内存 > 边缘缓存 (DO 被回收后接着记) > 库里 (每 20 分钟最多落一次); 换天时旧的留作前一天
  private async state(now: number): Promise<Saved> {
    const day = dayOf(now);
    if (this.day?.day === day) return this.day;
    // 冷唤醒并发入口共用一次加载, 各自恢复一份会让后到的顶掉先并入的 (#1396)
    if (this.loading) {
      await this.loading.catch(() => undefined);
      return this.state(now);
    }
    const p: Promise<Saved> = this.load(now, day).finally(() => {
      if (this.loading === p) this.loading = null;
    });
    this.loading = p;
    return p;
  }

  private async load(now: number, day: string): Promise<Saved> {
    const fresh: Saved = { day, since: now, wakes: 0, entries: {}, rows: [], restores: { edge: 0, store: 0, fresh: 1 } };
    let cur: Saved | null = null;
    // 内存里是昨天的: 直接换天, 不多读
    let old: Saved | null = this.day;
    if (!this.day) {
      const edge = await this.edge.get(this.edgeUrl).catch(() => null);
      // 边缘缓存不一致, 可能给出别的或更旧的一支 (#1396): 总读库, 库的进度或时间更新就从库接
      const store = (await this.storage?.get<Saved>(KEY_DAY)) ?? null;
      this.selfIO(`kv.get ${KEY_DAY}`, 1, 0);
      const live = edge?.day === day ? unfrozen(edge, store) : null;
      const stale = !!live && store?.day === day && (progress(store) > progress(live) || stamp(store) > stamp(live));
      if (live && !stale) cur = restored(live, "edge");
      else if (store?.day === day) {
        // #1387: 边缘缓存没接上 (过期或旧的), 从库里接: 上次并入到现在这段丢了
        cur = restored(store, "store");
        if (stale) cur.restores = { ...cur.restores!, stale: (cur.restores?.stale ?? 0) + 1 };
        cur.gaps = gapsWith(cur.gaps ?? [], { from: stamp(store) || store.since, to: now });
      } else old = newer([edge && unfrozen(edge, store), store].filter((x): x is Saved => !!x && x.day < day));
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
    const snapRows = snapshotOf(this.acc);
    for (const r of snapRows) {
      const k = rowKey(r.entry, r.stmt, r.plugin);
      const o = map.get(k);
      if (o) sumInto(o, r);
      else if (map.size < MAX_ROWS * 2) map.set(k, r);
      else {
        // 满了: 新来的比最小的一行重 (写加权, #1493) 就顶掉它 (#1281), 挤出去的按入口并进 rest (#1493, 原来并进 "其他 | 其他")
        const min = smallest(map);
        if (min && weight(r) > weight(min[1])) {
          map.delete(min[0]);
          map.set(k, r);
          foldRest((saved.rest ??= {}), min[1]);
        } else foldRest((saved.rest ??= {}), r);
      }
    }
    saved.rows = [...map.values()];
    // #1387: 按入口准确合计, 不受语句行封顶
    saved.byEntry ??= {};
    for (const r of snapRows) {
      const e = saved.byEntry[r.entry] || Object.keys(saved.byEntry).length < ENTRY_MAX ? r.entry : OTHER;
      sumInto((saved.byEntry[e] ??= { n: 0, r: 0, w: 0 }), r);
    }
    saved.at = now;
    saved.hours = intoActive(intoHour(saved.hours ?? {}, snapRows, this.hits, this.wakes, now), this.spans.splice(0));
    this.keep.into(saved.hours, now);
    saved.byWho = this.who.into(saved.byWho ?? {}, saved.hours, now);
    saved.wakes += this.wakes;
    for (const [e, n] of this.hits) saved.entries[e] = (saved.entries[e] ?? 0) + n;
    if (this.ms.size) for (const [e, n] of this.ms) (saved.ms ??= {})[e] = (saved.ms[e] ?? 0) + n;
    if (this.tape) saved.tapeP = (saved.tapeP ?? 0) + this.tape.merge(snapRows, this.hits, this.ms, now);
    [this.acc, this.hits, this.ms].forEach((m) => m.clear());
    this.wakes = 0;
    return saved;
  }
  // 边缘写排队, 轮到时写内存里最新那份, 旧快照不会晚于新的落地 (#1396)
  private save(saved: Saved): Promise<void> {
    this.writing = this.writing.then(() => this.edge.put(this.edgeUrl, this.day ?? saved).catch(() => undefined));
    return this.writing;
  }
  /** cron 每 30 分钟调一次: 离上次落库超过 persistMs 才落 (入口结束时已落过就不重复写); cron 冷唤醒 (#1528) 不落。 */
  async persist(now = Date.now()): Promise<void> {
    if (this.hold && !this.day) return;
    const saved = await this.merged(now);
    if (now - (saved.putAt ?? 0) >= this.persistMs) await this.put(saved, now);
    else this.tape?.maybe();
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

  /** 报表: 当天累计, 按读行数从大到小; prev 取前一天; seen 为假时不读跨天入口记录 (按接口页与归档不碰库, #1504)。 */
  async report(now = Date.now(), prev = false, seen = !prev): Promise<SqlMeterReport> {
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
    } else if (this.hold && !this.day) saved = ((x: Saved | null) => (this.selfIO(`kv.get ${KEY_DAY}`, 1, 0), x?.day === dayOf(now) ? x : null))((await this.storage?.get<Saved>(KEY_DAY)) ?? null);
    else {
      saved = await this.merged(now);
      await this.save(saved);
    }
    // #1511: 老格式 其他|其他 行读出时改名为遗留, 存的不动
    const rows = legacyRows(saved?.rows ?? []).sort((a, b) => b.r - a.r || b.w - a.w);
    // 合计含溢出 rest (#1493)
    const rest = Object.values(saved?.rest ?? {});
    const sum = (k: "r" | "w") => rows.reduce((n, r) => n + r[k], 0) + rest.reduce((n, r) => n + r[k], 0);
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
      hours: Object.values(saved?.hours ?? {}).map(legacyHour).sort((a, b) => a.at - b.at),
      ...(saved?.byEntry ? { byEntry: saved.byEntry, otherByEntry: otherByEntry(saved.byEntry, rows) } : {}),
      ...(saved?.rest ? { rest: saved.rest } : {}),
      ...(saved?.byWho ? { byWho: saved.byWho } : {}),
      ...(saved?.restores ? { restores: saved.restores } : {}),
      ...(saved?.gaps ? { gaps: saved.gaps } : {}),
      ...(this.tape ? { tape: this.tape.index, tapePoints: saved?.tapeP ?? 0 } : {}),
      ...(seen ? { seen: await this.seenNow(saved) } : {}),
    };
  }
}
