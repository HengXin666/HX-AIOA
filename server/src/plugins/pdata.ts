import { MAX_PDATA_BODY, MAX_PDATA_PAGE, type Contribution, type PDataItem, type PDataList } from "@hx-aioa/protocol";
import { MIGRATE_RETRY_MS, PDataD1, failedAt, hubGroups, migrateToD1 } from "./pdata-d1";
import { MemEngine } from "./pdata-mem";
import { SqlEngine } from "./pdata-sql";
import type { PDataAt, PDataDue, PDataEngine, PutResult } from "./pdata-types";
import { doneKeys, markDone } from "../migrations";
import { hasTable } from "../schema";

export type { PDataAt, PDataDue, PutResult } from "./pdata-types";
/** 声明了 pdata.store = "d1" 的插件存 D1 (#1438); db 为空 (本地开发, 没建库) 时照旧存 Hub SQLite。cache 不给用边缘缓存, null 不用快照。 */
export type PDataD1Opts = { db: D1Database | null | undefined; hub: string; plugins: readonly string[]; cache?: Cache | null };
// mem: D1 已装进内存; sql: 存量还没搬走 (或搬失败), Hub SQLite 为准; down: 装入失败, 读空写报错, 稍后重试
type Mode = "pending" | "mem" | "sql" | "down";
// 装入失败 (D1 暂时不通) 多久后再试
const LOAD_RETRY_MS = 60_000;
// Hub 记下 D1 表已建过 (#1480): 之后冷唤醒不再发建表语句, 也不会对还没建的表先读
const SCHEMA_KEY = "pdata_d1_schema";

const typeOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

/** 按集合声明校验: 只能有声明过的字段, 类型要对; 没声明 fields 的集合只要求是对象。 */
export function checkBody(coll: Contribution, body: unknown): string | null {
  if (typeOf(body) !== "object") return "body 必须是对象";
  const text = JSON.stringify(body);
  if (text.length > MAX_PDATA_BODY) return `body 超过 ${MAX_PDATA_BODY} 字`;
  if (!coll.fields) return null;
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    const want = Object.hasOwn(coll.fields, k) ? coll.fields[k] : undefined;
    if (!want) return `集合 ${coll.id} 没有声明字段 ${k}`;
    if (v !== null && typeOf(v) !== want) return `字段 ${k} 应为 ${want}`;
  }
  return null;
}

/**
 * 插件通用数据层: (账号, 插件, 集合, id) 一行。ver 做乐观锁 (不匹配 409), 删除写墓碑,
 * rev 是 (账号, 插件) 内递增的变更序号, 客户端按 since 增量同步 (#379)。
 * 按插件声明分流 (#1438): 声明存 D1 的插件进内存引擎 (D1 为准, 内存是热副本, 写在入口返回前 settle 落库), 其余在 Hub SQLite。
 */
export class PDataStore {
  private readonly sql: SqlEngine;
  private readonly mem: MemEngine | null = null;
  private readonly d1: PDataD1 | null = null;
  private readonly d1Plugins: ReadonlySet<string> = new Set();
  private mode: Mode = "pending";
  private retryAt = 0;
  private loading: Promise<void> | null = null;
  private firstLoad: Promise<void> | undefined;
  private loaded = () => undefined as void;

  constructor(
    private readonly db: SqlStorage,
    ats: Record<string, PDataAt> = {},
    opts?: PDataD1Opts,
  ) {
    const plugins = opts?.db ? new Set(opts.plugins) : new Set<string>();
    this.sql = new SqlEngine(db, ats, plugins);
    if (!opts?.db || !plugins.size) return;
    this.d1Plugins = plugins;
    this.d1 = new PDataD1(opts.db, opts.hub, opts.cache);
    const d1 = this.d1;
    this.mem = new MemEngine(Object.fromEntries(Object.entries(ats).filter(([p]) => plugins.has(p))), (op) => d1.push(op));
    this.firstLoad = new Promise<void>((r) => (this.loaded = r));
  }

  private on(plugin: string): PDataEngine {
    return this.mem && this.mode !== "sql" && this.d1Plugins.has(plugin) ? this.mem : this.sql;
  }

  /** 还要不要装入 (入口开头查, 不读库): 没配 D1 或已装入为假; 失败后等重试期。 */
  needsLoad(now = Date.now()): boolean {
    return !!this.mem && this.mode !== "mem" && now >= this.retryAt;
  }

  /** 第一次装入结束 (成败都算) 时完成, 插件启动等它; 没配 D1 返回 undefined。只等不发起: D1 读要在 blockConcurrencyWhile 里发起, 在外面发起的 I/O 会被它挡住。 */
  booting(): Promise<void> | undefined {
    return this.firstLoad;
  }

  /** 唤醒时装入 (在任何插件读写之前): 有存量先搬进 D1, 再从 D1 (或边缘快照) 装进内存; 不抛错, 失败回落并记重试时间。 */
  load(now = Date.now()): Promise<void> {
    if (!this.needsLoad(now)) return Promise.resolve();
    this.loading ??= this.doLoad(now).finally(() => ((this.loading = null), this.loaded()));
    return this.loading;
  }

  private async doLoad(now: number): Promise<void> {
    const d1 = this.d1!;
    const meta = hasTable(this.db, "ev_meta");
    d1.schemaKnown = meta && doneKeys(this.db, [SCHEMA_KEY]).size > 0;
    const plugins = [...this.d1Plugins];
    const groups = hubGroups(this.db, plugins);
    if (groups.length) {
      const failed = failedAt(this.db);
      const wait = now - failed < MIGRATE_RETRY_MS;
      try {
        if (wait) throw new Error(`上次迁移失败, ${new Date(failed + MIGRATE_RETRY_MS).toISOString()} 后再试`);
        const r = await migrateToD1(this.db, d1, plugins, groups, now);
        console.log("插件数据已搬进 D1:", JSON.stringify(r));
      } catch (e) {
        if (!wait) console.error("插件数据搬进 D1 失败, 继续用 Hub 库:", e);
        this.mode = "sql";
        this.retryAt = (wait ? failed : now) + MIGRATE_RETRY_MS;
        for (const p of plugins) this.sql.enableAt(p);
        return;
      }
    }
    try {
      const snap = await d1.fill();
      if (meta && !d1.schemaKnown) markDone(this.db, SCHEMA_KEY, now);
      this.mem!.load(snap.rows, snap.seq);
      this.mode = "mem";
    } catch (e) {
      console.error("插件数据从 D1 装入失败, 稍后重试:", e);
      this.mode = "down";
      this.retryAt = now + LOAD_RETRY_MS;
    }
  }

  /** 入口返回前调: 内存引擎排队的改动按顺序落 D1; 没有就立即返回, 失败留着下次。 */
  settle(): Promise<void> {
    if (!this.d1?.pending) return Promise.resolve();
    return this.d1.settle(() => this.mem!.snapshot());
  }

  /** 实例数据整份删掉 (删号时): D1 那份与内存一起清。 */
  async wipe(): Promise<void> {
    if (!this.d1) return;
    this.mem!.clear();
    await this.d1.wipe();
  }

  /** (账号, 插件) 当前的最大 rev: 只查 rev, 不扫整组; 调用方据此判断自己存的快照还新不新。 */
  rev(acct: string, plugin: string): number {
    return this.on(plugin).rev(acct, plugin);
  }

  list(acct: string, plugin: string, coll: string, since = 0, limit = MAX_PDATA_PAGE): PDataList {
    return this.on(plugin).list(acct, plugin, coll, since, limit);
  }

  get(acct: string, plugin: string, coll: string, id: string): PDataItem | null {
    return this.on(plugin).get(acct, plugin, coll, id);
  }

  /** 写一行: ver 必须等于当前 ver (不存在为 0); 内容没变不写库。墓碑也占行数, 满了先回收最早的墓碑, 活行才是真正的上限。 */
  put(acct: string, plugin: string, coll: string, id: string, ver: number, body: unknown, now = Date.now()): PutResult {
    return this.on(plugin).put(acct, plugin, coll, id, ver, body, now);
  }

  /** 删除写墓碑, 同步方据此删本地副本。 */
  remove(acct: string, plugin: string, coll: string, id: string, ver: number, now = Date.now()): PutResult {
    return this.on(plugin).remove(acct, plugin, coll, id, ver, now);
  }

  /** id 以 prefix 开头且没删的行 (待办按群读); 不扫别的群; 群名里的 _ % 不会被当通配符。 */
  withPrefix(acct: string, plugin: string, coll: string, prefix: string): PDataItem[] {
    return this.on(plugin).withPrefix(acct, plugin, coll, prefix);
  }

  /** 到点时刻在 (after, until] 里的行 (插件声明了 at 的集合), 所有账号, 按时刻排。 */
  due(plugin: string, coll: string, after: number, until: number, limit: number, offset = 0): PDataDue[] {
    return this.on(plugin).due(plugin, coll, after, until, limit, offset);
  }

  /** 某插件集合在所有账号下, body 里 fields 都有值的有效行 (一次性迁移用, 会扫整组)。 */
  allWith(plugin: string, coll: string, fields: string[]): { acct: string; item: PDataItem }[] {
    return this.on(plugin).allWith(plugin, coll, fields);
  }

  /** 一次性迁移导入: 已有同 id 的行就跳过 (重复跑不重复写), 保留原 updated; 不受配额限制, 旧数据一条不丢。 */
  importRow(acct: string, plugin: string, coll: string, id: string, body: unknown, updated: number): boolean {
    return this.on(plugin).importRow(acct, plugin, coll, id, body, updated);
  }

  /** 卸载时选择彻底清除; rev 计数保留, 客户端看到数据消失靠 plugin_update (disabled) 全量重拉。 */
  purge(acct: string, plugin: string): number {
    return this.on(plugin).purge(acct, plugin);
  }

  /** 账号删了 (#200): 这个账号在所有插件下的数据与计数都删 (不会再有客户端来拉)。 */
  dropAccount(acct: string): number {
    return this.sql.dropAccount(acct) + (this.mem && this.mode === "mem" ? this.mem.dropAccount(acct) : 0);
  }
}
