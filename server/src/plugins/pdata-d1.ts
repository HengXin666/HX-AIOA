import { lit } from "../mail/d1";
import { inserts } from "../mail/migrate";
import { hasTable } from "../schema";
import { stable } from "../schema-ver";
import type { MemOp, StoredRow, StoredSeq } from "./pdata-mem";

// 存 D1 的插件数据 (#1438, 库 TEMP_MAIL_DB, 前缀 aioa_): 主键即表; hub 是 DO 实例 (主 Hub 为空串, 子号 Hub 为实例 id), 每个实例只读写自己那份
export const PDATA_T = "aioa_pdata";
export const SEQ_T = "aioa_pdata_seq";
export const VER_T = "aioa_pdata_ver";
const COLS = "acct, plugin, coll, id, ver, rev, updated, deleted, body";
const PK = "hub, acct, plugin, coll, id";
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ${PDATA_T} (hub TEXT NOT NULL, acct TEXT NOT NULL, plugin TEXT NOT NULL, coll TEXT NOT NULL, id TEXT NOT NULL, ver INTEGER NOT NULL, rev INTEGER NOT NULL, updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, body TEXT, PRIMARY KEY (${PK})) WITHOUT ROWID`,
  // n 只在写这一行 (回收, 清除, 迁移) 时记下, 装入时按行数算
  `CREATE TABLE IF NOT EXISTS ${SEQ_T} (hub TEXT NOT NULL, acct TEXT NOT NULL, plugin TEXT NOT NULL, rev INTEGER NOT NULL, n INTEGER NOT NULL, gc INTEGER NOT NULL, PRIMARY KEY (hub, acct, plugin)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS ${VER_T} (hub TEXT PRIMARY KEY, v INTEGER NOT NULL) WITHOUT ROWID`,
];
const SET_ROW = "ver = excluded.ver, rev = excluded.rev, updated = excluded.updated, deleted = excluded.deleted, body = excluded.body";
const SET_SEQ = "rev = excluded.rev, n = excluded.n, gc = excluded.gc";
// 一批最多几条语句: 每批末尾带版本行, 批内原子, 版本号总能对上 D1 里的内容
const CHUNK = 40;
const MIGRATE_BATCH = 20;
// 迁移失败的时间记在 Hub ev_meta, 6 小时内不再重搬 (照邮件迁移 #1408)
export const FAIL_KEY = "pdata_d1_migrate_fail";
export const MIGRATE_RETRY_MS = 6 * 3_600_000;
// 边缘快照: 键带实例与版本, 版本变了旧键自然作废; 格式改了换 SNAP_FMT
const SNAP_HOST = "https://pdata-d1.aioa.internal/";
const SNAP_FMT = "1";
const SNAP_TTL_SEC = 86_400;
const MAIN_HUB = "main";

type Arg = string | number | null;
export type Stmt = { sql: string; args: Arg[] };
type Queued = { key?: string; stmt: Stmt };
export type Snapshot = { rows: StoredRow[]; seq: StoredSeq[] };
export type MigrateReport = { rows: number; groups: number; statements: number };

function edge(): Cache | null {
  return (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default ?? null;
}

const seqStmt = (hub: string, s: StoredSeq): Stmt => ({ sql: `INSERT INTO ${SEQ_T} (hub, acct, plugin, rev, n, gc) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (hub, acct, plugin) DO UPDATE SET ${SET_SEQ}`, args: [hub, s.acct, s.plugin, s.rev, s.n, s.gc] });

/** 一次内存改动对应的 D1 语句; 带 key 的同键后写覆盖先写 (同一行或同一组计数), 不带 key 的是屏障。 */
export function opStmts(hub: string, op: MemOp): Queued[] {
  switch (op.t) {
    case "row": {
      const r = op.row;
      const key = JSON.stringify([op.acct, op.plugin, op.coll, r.id]);
      return [{ key, stmt: { sql: `INSERT INTO ${PDATA_T} (hub, ${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (${PK}) DO UPDATE SET ${SET_ROW}`, args: [hub, op.acct, op.plugin, op.coll, r.id, r.ver, r.rev, r.updated, r.deleted, r.body] } }];
    }
    case "del":
      return [{ key: JSON.stringify([op.acct, op.plugin, op.coll, op.id]), stmt: { sql: `DELETE FROM ${PDATA_T} WHERE hub = ? AND acct = ? AND plugin = ? AND coll = ? AND id = ?`, args: [hub, op.acct, op.plugin, op.coll, op.id] } }];
    case "seq":
      return [{ key: JSON.stringify([op.seq.acct, op.seq.plugin]), stmt: seqStmt(hub, op.seq) }];
    case "purge":
      return [{ stmt: { sql: `DELETE FROM ${PDATA_T} WHERE hub = ? AND acct = ? AND plugin = ?`, args: [hub, op.acct, op.plugin] } }];
    case "drop":
      return [SEQ_T, PDATA_T].map((t) => ({ stmt: { sql: `DELETE FROM ${t} WHERE hub = ? AND acct = ?`, args: [hub, op.acct] } }));
  }
}

/**
 * 一个 Hub 实例在 D1 上的那份插件数据: 改动先排队, settle 按顺序一批落库 (末尾版本行加一), 失败留着下次再试;
 * 装入先读版本行 (1 行), 边缘快照同版本就用, 否则整份读并写快照。
 */
export class PDataD1 {
  v = 0;
  schemaKnown = false;
  private queue: Queued[] = [];
  private chain: Promise<void> = Promise.resolve();
  private schema: Promise<void> | null = null;
  private readonly cache: Cache | null;

  constructor(
    readonly db: D1Database,
    readonly hub: string,
    cache?: Cache | null,
  ) {
    this.cache = cache === undefined ? edge() : cache;
  }

  private running = 0;

  /** 还有没落完的: 排着的, 或正在写的一批 (别的请求取走了这次写的行, 也要等它写完)。 */
  get pending(): number {
    return this.queue.length + this.running;
  }

  push(op: MemOp): void {
    for (const q of opStmts(this.hub, op)) {
      if (q.key !== undefined) {
        let i = this.queue.length - 1;
        while (i >= 0 && this.queue[i]!.key !== undefined && this.queue[i]!.key !== q.key) i--;
        if (i >= 0 && this.queue[i]!.key === q.key) {
          this.queue[i] = q;
          continue;
        }
      }
      this.queue.push(q);
    }
  }

  /** 丢掉没落库的改动 (实例删了时)。 */
  drop(): void {
    this.queue = [];
  }

  /** 建表 (每个实例只发一次); 首次读也先走它, 不对还没建的表发查询 (#1480)。 */
  ensure(): Promise<void> {
    this.schema ??= this.db
      .batch(SCHEMA.map((q) => this.db.prepare(q)))
      .then(() => undefined)
      .catch((e: unknown) => {
        this.schema = null;
        throw e;
      });
    return this.schema;
  }

  /** 写一批, 末尾把版本号加一; 批内原子。 */
  async write(stmts: Stmt[]): Promise<void> {
    await this.ensure();
    const next = this.v + 1;
    const ver = { sql: `INSERT INTO ${VER_T} (hub, v) VALUES (?, ?) ON CONFLICT (hub) DO UPDATE SET v = excluded.v`, args: [this.hub, next] };
    await this.db.batch([...stmts, ver].map((s) => this.db.prepare(s.sql).bind(...s.args)));
    this.v = next;
  }

  /** 按顺序落队列 (多次调用串行); 全部落完时记边缘快照。不抛错, 失败留队列并报错日志。 */
  settle(snap: () => Snapshot): Promise<void> {
    this.running++;
    const run = this.chain.then(() => this.flush(snap)).finally(() => this.running--);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async flush(snap: () => Snapshot): Promise<void> {
    if (!this.queue.length) return;
    while (this.queue.length) {
      const part = this.queue.splice(0, CHUNK);
      try {
        await this.write(part.map((q) => q.stmt));
      } catch (e) {
        this.queue.unshift(...part);
        console.error("插件数据落 D1 失败, 下次请求再试:", e);
        return;
      }
    }
    await this.snapPut(this.v, snap());
  }

  /** 读本实例的版本号; 没有行当 0。schemaKnown 为假 (Hub 还没记下建过表) 时先建表。 */
  async readVer(): Promise<number> {
    if (!this.schemaKnown) await this.ensure();
    this.v = (await this.db.prepare(`SELECT v FROM ${VER_T} WHERE hub = ?`).bind(this.hub).first<number>("v")) ?? 0;
    return this.v;
  }

  /** 冷唤醒装入: 版本 0 是还没有数据; 快照同版本就用, 否则整份读。 */
  async fill(): Promise<Snapshot> {
    const v = await this.readVer();
    if (!v) return { rows: [], seq: [] };
    const hit = await this.snapGet(v);
    if (hit) return hit;
    const [rows, seq] = await this.db.batch([
      this.db.prepare(`SELECT ${COLS} FROM ${PDATA_T} WHERE hub = ?`).bind(this.hub),
      this.db.prepare(`SELECT acct, plugin, rev, n, gc FROM ${SEQ_T} WHERE hub = ?`).bind(this.hub),
    ]);
    const snap = { rows: (rows?.results ?? []) as StoredRow[], seq: (seq?.results ?? []) as StoredSeq[] };
    await this.snapPut(v, snap);
    return snap;
  }

  /** 实例删了: D1 那份删掉, 版本号照样往上走 (不让旧快照被新数据的同版本号读到)。 */
  wipe(): Promise<void> {
    this.queue = [PDATA_T, SEQ_T].map((t) => ({ stmt: { sql: `DELETE FROM ${t} WHERE hub = ?`, args: [this.hub] } }));
    return this.settle(() => ({ rows: [], seq: [] }));
  }

  private snapUrl(v: number): string {
    return `${SNAP_HOST}${SNAP_FMT}/${encodeURIComponent(this.hub || MAIN_HUB)}/${v}`;
  }

  private async snapGet(v: number): Promise<Snapshot | null> {
    const res = await this.cache?.match(this.snapUrl(v)).catch(() => undefined);
    return res ? ((await res.json().catch(() => null)) as Snapshot | null) : null;
  }

  private async snapPut(v: number, snap: Snapshot): Promise<void> {
    if (!this.cache) return;
    const res = new Response(JSON.stringify(snap), { headers: { "content-type": "application/json", "cache-control": `max-age=${SNAP_TTL_SEC}` } });
    await this.cache.put(this.snapUrl(v), res).catch((e: unknown) => console.error("插件数据快照写入失败:", e));
  }
}

type SeqRow = { acct: string; plugin: string; rev: number; n: number };

/** Hub SQLite 里还有这些插件的行 (pdata_seq 有行就有, 小表; 稳定读, 没写过不再读库)。 */
export function hubGroups(sql: SqlStorage, plugins: readonly string[]): SeqRow[] {
  return plugins.flatMap((p) => stable<SeqRow>(sql, "pdata_seq", "SELECT acct, plugin, rev, n FROM pdata_seq WHERE plugin = ?", p));
}

/** 上次迁移失败的时间 (没有为 0)。 */
export function failedAt(sql: SqlStorage): number {
  return hasTable(sql, "ev_meta") ? (sql.exec<{ v: number }>("SELECT v FROM ev_meta WHERE k = ?", FAIL_KEY).toArray()[0]?.v ?? 0) : 0;
}

/**
 * 存量一次迁移: Hub SQLite 里这些插件的行 (含墓碑, 保留 ver/rev/updated) 与计数 (清除下限, 行数, 回收线) 整份写进 D1,
 * D1 全部成功后才删 Hub 里的 pdata / pdata_at / pdata_seq / pdata_gc / pdata_at_v; 失败记标记并抛错, Hub 行不动。
 * D1 已有同键的行不覆盖, 只有 rev 更新的才换 (上次搬了一半之后 Hub 上又改过的), 重跑幂等。
 */
export async function migrateToD1(sql: SqlStorage, d1: PDataD1, plugins: readonly string[], groups: SeqRow[], now = Date.now()): Promise<MigrateReport> {
  const failed = failedAt(sql);
  try {
    const rows: StoredRow[] = [];
    const seq: string[] = [];
    for (const g of groups) {
      rows.push(...sql.exec<StoredRow>(`SELECT ${COLS} FROM pdata WHERE acct = ? AND plugin = ?`, g.acct, g.plugin).toArray());
      const gc = sql.exec<{ rev: number }>("SELECT rev FROM pdata_gc WHERE acct = ? AND plugin = ?", g.acct, g.plugin).toArray()[0]?.rev ?? 0;
      seq.push(`(${[d1.hub, g.acct, g.plugin, g.rev, g.n, gc].map(lit).join(", ")})`);
    }
    const tuple = (r: StoredRow) => `(${[d1.hub, r.acct, r.plugin, r.coll, r.id, r.ver, r.rev, r.updated, r.deleted].map(lit).join(", ")}, ${r.body === null ? "NULL" : lit(r.body)})`;
    const stmts = [
      ...inserts(`INSERT INTO ${PDATA_T} (hub, ${COLS}) VALUES`, rows.map(tuple)).map((q) => `${q} ON CONFLICT (${PK}) DO UPDATE SET ${SET_ROW} WHERE excluded.rev > ${PDATA_T}.rev`),
      ...inserts(`INSERT INTO ${SEQ_T} (hub, acct, plugin, rev, n, gc) VALUES`, seq).map((q) => `${q} ON CONFLICT (hub, acct, plugin) DO UPDATE SET rev = MAX(rev, excluded.rev), n = excluded.n, gc = MAX(gc, excluded.gc)`),
    ].map((q) => ({ sql: q, args: [] }));
    await d1.readVer();
    for (let i = 0; i < stmts.length; i += MIGRATE_BATCH) await d1.write(stmts.slice(i, i + MIGRATE_BATCH));
    for (const g of groups) for (const t of ["pdata", "pdata_at", "pdata_seq", "pdata_gc"]) sql.exec(`DELETE FROM ${t} WHERE acct = ? AND plugin = ?`, g.acct, g.plugin);
    for (const p of plugins) sql.exec("DELETE FROM pdata_at_v WHERE plugin = ?", p);
    if (failed) sql.exec("DELETE FROM ev_meta WHERE k = ?", FAIL_KEY);
    return { rows: rows.length, groups: groups.length, statements: stmts.length };
  } catch (e) {
    if (hasTable(sql, "ev_meta")) sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", FAIL_KEY, now);
    throw e;
  }
}
