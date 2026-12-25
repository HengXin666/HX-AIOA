import { MAX_PDATA_BODY, MAX_PDATA_PAGE, MAX_PDATA_ROWS, type Contribution, type PDataItem, type PDataList } from "@hx-aioa/protocol";
import { ensureColumns } from "../schema";
import { stable } from "../schema-ver";

type Row = { id: string; ver: number; rev: number; updated: number; deleted: number; body: string | null };
export type PutResult = { ok: PDataItem } | { conflict: PDataItem | null } | { error: string };
/** 插件给自己集合的行算的到点时刻 (没有返回 null), 内核记进 pdata_at, 按时刻取下一条不扫整表; of 的规则改了就加 v, 下次唤醒重算。 */
export type PDataAt = { v: number; of: (coll: string, item: PDataItem) => number | null };
export type PDataDue = { acct: string; id: string; at: number };
// 按前缀读的快照: 记下当时 (账号, 插件) 的最大 rev, 再读只查 rev, 没变不重扫整组
type Snap = { acct: string; plugin: string; coll: string; prefix: string; rev: number; rows: Row[] };
const MAX_SNAPS = 64;
const snapKey = (acct: string, plugin: string, coll: string, prefix: string) => `${acct}\u0000${plugin}\u0000${coll}\u0000${prefix}`;

const toItem = (r: Row): PDataItem => ({
  id: r.id,
  ver: r.ver,
  rev: r.rev,
  updated: r.updated,
  ...(r.deleted ? { deleted: true as const } : { body: JSON.parse(r.body ?? "null") }),
});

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

// (账号, 插件) 内各集合的最大 rev: 逐个集合跳着取, 每步都走 pdata_coll_rev, 读行只和集合数有关
const MAX_REV_SQL =
  "WITH RECURSIVE c(coll) AS (SELECT MIN(coll) FROM pdata WHERE acct = ? AND plugin = ? UNION ALL SELECT (SELECT MIN(coll) FROM pdata WHERE acct = ? AND plugin = ? AND coll > c.coll) FROM c WHERE c.coll IS NOT NULL) SELECT MAX((SELECT MAX(rev) FROM pdata WHERE acct = ? AND plugin = ? AND coll = c.coll)) AS m FROM c WHERE c.coll IS NOT NULL";

/**
 * 插件通用数据层: (账号, 插件, 集合, id) 一行。ver 做乐观锁 (不匹配 409), 删除写墓碑,
 * rev 是 (账号, 插件) 内递增的变更序号, 客户端按 since 增量同步。每次写只按主键与索引读几行, 不随行数变多 (#379)。
 */
export class PDataStore {
  private readonly snaps = new Map<string, Snap>();

  constructor(
    private readonly sql: SqlStorage,
    private readonly ats: Record<string, PDataAt> = {},
  ) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS pdata (acct TEXT NOT NULL, plugin TEXT NOT NULL, coll TEXT NOT NULL, id TEXT NOT NULL, ver INTEGER NOT NULL, rev INTEGER NOT NULL, updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, body TEXT, PRIMARY KEY (acct, plugin, coll, id))",
    );
    sql.exec("CREATE INDEX IF NOT EXISTS pdata_coll_rev ON pdata (acct, plugin, coll, rev)");
    // 只收墓碑: 满了回收最早的墓碑一步定位; 改活行不碰它
    sql.exec("CREATE INDEX IF NOT EXISTS pdata_tomb ON pdata (acct, plugin, rev) WHERE deleted = 1");
    // rev 是清除时记下的下限 (之后重新写入也不落到旧 rev 下面); n 是行数 (含墓碑), 只在新建, 回收, 清除时写
    sql.exec("CREATE TABLE IF NOT EXISTS pdata_seq (acct TEXT NOT NULL, plugin TEXT NOT NULL, rev INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (acct, plugin))");
    if (ensureColumns(sql, "pdata_seq", [["n", "INTEGER NOT NULL DEFAULT 0"]]).size) {
      sql.exec("INSERT INTO pdata_seq (acct, plugin, rev, n) SELECT acct, plugin, 0, COUNT(*) FROM pdata WHERE true GROUP BY acct, plugin ON CONFLICT (acct, plugin) DO UPDATE SET n = excluded.n");
    }
    // 回收墓碑时记下被回收的最大 rev: since 比它小的增量会漏掉删除, 要整份重拉
    sql.exec("CREATE TABLE IF NOT EXISTS pdata_gc (acct TEXT NOT NULL, plugin TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (acct, plugin))");
    sql.exec("CREATE TABLE IF NOT EXISTS pdata_at (acct TEXT NOT NULL, plugin TEXT NOT NULL, coll TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (acct, plugin, coll, id)) WITHOUT ROWID");
    sql.exec("CREATE INDEX IF NOT EXISTS pdata_at_at ON pdata_at (plugin, coll, at)");
    sql.exec("CREATE TABLE IF NOT EXISTS pdata_at_v (plugin TEXT PRIMARY KEY, v INTEGER NOT NULL)");
    for (const [plugin, spec] of Object.entries(ats)) this.rebuildAt(plugin, spec);
  }

  // 规则版本变了 (含第一次) 才整份重算这个插件的到点时刻, 平时唤醒只读一行版本
  private rebuildAt(plugin: string, spec: PDataAt): void {
    if (stable<{ v: number }>(this.sql, "pdata_at_v", "SELECT v FROM pdata_at_v WHERE plugin = ?", plugin)[0]?.v === spec.v) return;
    this.sql.exec("DELETE FROM pdata_at WHERE plugin = ?", plugin);
    const rows = this.sql.exec<Row & { acct: string; coll: string }>("SELECT acct, coll, id, ver, rev, updated, deleted, body FROM pdata WHERE plugin = ? AND deleted = 0", plugin).toArray();
    for (const r of rows) this.keyAt(r.acct, plugin, r.coll, toItem(r));
    this.sql.exec("INSERT INTO pdata_at_v (plugin, v) VALUES (?, ?) ON CONFLICT (plugin) DO UPDATE SET v = excluded.v", plugin, spec.v);
  }

  // 行写完后同步它的到点时刻; 没声明 at 的插件不读不写
  private keyAt(acct: string, plugin: string, coll: string, item: PDataItem): void {
    const spec = this.ats[plugin];
    if (!spec) return;
    const v = item.deleted ? null : spec.of(coll, item);
    const at = v !== null && Number.isFinite(v) ? v : null;
    const cur = this.sql.exec<{ at: number }>("SELECT at FROM pdata_at WHERE acct = ? AND plugin = ? AND coll = ? AND id = ?", acct, plugin, coll, item.id).toArray()[0]?.at;
    if (at === (cur ?? null)) return;
    if (at === null) this.sql.exec("DELETE FROM pdata_at WHERE acct = ? AND plugin = ? AND coll = ? AND id = ?", acct, plugin, coll, item.id);
    else this.sql.exec("INSERT INTO pdata_at (acct, plugin, coll, id, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (acct, plugin, coll, id) DO UPDATE SET at = excluded.at", acct, plugin, coll, item.id, at);
  }

  private gcRev(acct: string, plugin: string): number {
    return this.sql.exec<{ rev: number }>("SELECT rev FROM pdata_gc WHERE acct = ? AND plugin = ?", acct, plugin).toArray()[0]?.rev ?? 0;
  }

  private seq(acct: string, plugin: string): { rev: number; n: number } {
    return this.sql.exec<{ rev: number; n: number }>("SELECT rev, n FROM pdata_seq WHERE acct = ? AND plugin = ?", acct, plugin).toArray()[0] ?? { rev: 0, n: 0 };
  }

  private setCount(acct: string, plugin: string, n: number): void {
    this.sql.exec("INSERT INTO pdata_seq (acct, plugin, rev, n) VALUES (?, ?, 0, ?) ON CONFLICT (acct, plugin) DO UPDATE SET n = excluded.n", acct, plugin, n);
  }

  // 配额满时回收最早的一条墓碑腾位置; 没有墓碑可收才算满
  private recycle(acct: string, plugin: string): boolean {
    const t = this.sql.exec<{ coll: string; id: string; rev: number }>("SELECT coll, id, rev FROM pdata WHERE acct = ? AND plugin = ? AND deleted = 1 ORDER BY rev LIMIT 1", acct, plugin).toArray()[0];
    if (!t) return false;
    this.sql.exec("DELETE FROM pdata WHERE acct = ? AND plugin = ? AND coll = ? AND id = ?", acct, plugin, t.coll, t.id);
    this.sql.exec("INSERT INTO pdata_gc (acct, plugin, rev) VALUES (?, ?, ?) ON CONFLICT (acct, plugin) DO UPDATE SET rev = MAX(rev, excluded.rev)", acct, plugin, t.rev);
    return true;
  }

  private row(acct: string, plugin: string, coll: string, id: string): Row | undefined {
    return this.sql.exec<Row>("SELECT id, ver, rev, updated, deleted, body FROM pdata WHERE acct = ? AND plugin = ? AND coll = ? AND id = ?", acct, plugin, coll, id).toArray()[0];
  }

  // 当前最大 rev: 墓碑保留 rev, 只有清除与回收会删掉行, 它们各自记下的下限补上
  private maxRev(acct: string, plugin: string, floor = this.seq(acct, plugin).rev): number {
    const live = this.sql.exec<{ m: number | null }>(MAX_REV_SQL, acct, plugin, acct, plugin, acct, plugin).toArray()[0]?.m ?? 0;
    return Math.max(floor, this.gcRev(acct, plugin), live);
  }

  /** (账号, 插件) 当前的最大 rev: 只查 rev (约 5 行), 不扫整组; 调用方据此判断自己存的快照还新不新。 */
  rev(acct: string, plugin: string): number {
    return this.maxRev(acct, plugin);
  }

  list(acct: string, plugin: string, coll: string, since = 0, limit = MAX_PDATA_PAGE): PDataList {
    const n = Math.max(1, Math.min(limit, MAX_PDATA_PAGE));
    const reset = since > 0 && since < this.gcRev(acct, plugin);
    if (reset) since = 0;
    const rows = this.sql
      .exec<Row>("SELECT id, ver, rev, updated, deleted, body FROM pdata WHERE acct = ? AND plugin = ? AND coll = ? AND rev > ? ORDER BY rev LIMIT ?", acct, plugin, coll, since, n + 1)
      .toArray();
    const more = rows.length > n;
    const items = rows.slice(0, n).map(toItem);
    return { items, rev: items.length ? items[items.length - 1]!.rev : since, more, ...(reset ? { reset: true as const } : {}) };
  }

  get(acct: string, plugin: string, coll: string, id: string): PDataItem | null {
    const r = this.row(acct, plugin, coll, id);
    return r ? toItem(r) : null;
  }

  /** 写一行: ver 必须等于当前 ver (不存在为 0); 内容没变不写库。墓碑也占行数, 满了先回收最早的墓碑, 活行才是真正的上限。 */
  put(acct: string, plugin: string, coll: string, id: string, ver: number, body: unknown, now = Date.now()): PutResult {
    const cur = this.row(acct, plugin, coll, id);
    if ((cur?.ver ?? 0) !== ver) return { conflict: cur ? toItem(cur) : null };
    const text = JSON.stringify(body);
    if (cur && !cur.deleted && cur.body === text) return { ok: toItem(cur) };
    const seq = this.seq(acct, plugin);
    let n = seq.n;
    if (!cur && n >= MAX_PDATA_ROWS) {
      if (!this.recycle(acct, plugin)) return { error: `每个插件最多 ${MAX_PDATA_ROWS} 行数据 (含已删除的墓碑)` };
      n -= 1;
    }
    const next: Row = { id, ver: ver + 1, rev: this.maxRev(acct, plugin, seq.rev) + 1, updated: now, deleted: 0, body: text };
    if (cur) this.sql.exec("UPDATE pdata SET ver = ?, rev = ?, updated = ?, deleted = 0, body = ? WHERE acct = ? AND plugin = ? AND coll = ? AND id = ?", next.ver, next.rev, now, text, acct, plugin, coll, id);
    else {
      this.sql.exec("INSERT INTO pdata (acct, plugin, coll, id, ver, rev, updated, deleted, body) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)", acct, plugin, coll, id, next.ver, next.rev, now, text);
      this.setCount(acct, plugin, n + 1);
    }
    const item = toItem(next);
    this.keyAt(acct, plugin, coll, item);
    this.patchSnaps(acct, plugin, coll, next);
    return { ok: item };
  }

  /** 删除写墓碑, 同步方据此删本地副本。 */
  remove(acct: string, plugin: string, coll: string, id: string, ver: number, now = Date.now()): PutResult {
    const cur = this.row(acct, plugin, coll, id);
    if (!cur || cur.ver !== ver) return { conflict: cur ? toItem(cur) : null };
    if (cur.deleted) return { ok: toItem(cur) };
    const next: Row = { id, ver: ver + 1, rev: this.maxRev(acct, plugin) + 1, updated: now, deleted: 1, body: null };
    this.sql.exec("UPDATE pdata SET ver = ?, rev = ?, updated = ?, deleted = 1, body = NULL WHERE acct = ? AND plugin = ? AND coll = ? AND id = ?", next.ver, next.rev, now, acct, plugin, coll, id);
    const item = toItem(next);
    this.keyAt(acct, plugin, coll, item);
    this.patchSnaps(acct, plugin, coll, next);
    return { ok: item };
  }

  /** id 以 prefix 开头且没删的行 (待办按群读); 走主键范围, 不扫别的群; 群名里的 _ % 不会被当通配符。 */
  withPrefix(acct: string, plugin: string, coll: string, prefix: string): PDataItem[] {
    const k = snapKey(acct, plugin, coll, prefix);
    const rev = this.maxRev(acct, plugin);
    const hit = this.snaps.get(k);
    if (hit && hit.rev === rev) return hit.rows.map(toItem);
    const rows = this.sql
      .exec<Row>("SELECT id, ver, rev, updated, deleted, body FROM pdata WHERE acct = ? AND plugin = ? AND coll = ? AND id >= ? AND id < ? AND deleted = 0", acct, plugin, coll, prefix, `${prefix}\uffff`)
      .toArray();
    this.snaps.delete(k);
    if (this.snaps.size >= MAX_SNAPS) this.snaps.delete(this.snaps.keys().next().value!);
    this.snaps.set(k, { acct, plugin, coll, prefix, rev, rows });
    return rows.map(toItem);
  }

  // 写成功后就地改快照里那一行并跟上 rev (这次写之前快照是最新的才跟, 否则丢掉), 对账写了几行不逼下一次读重扫整组
  private patchSnaps(acct: string, plugin: string, coll: string, row: Row): void {
    for (const [k, s] of this.snaps) {
      if (s.acct !== acct || s.plugin !== plugin) continue;
      if (s.rev !== row.rev - 1) {
        this.snaps.delete(k);
        continue;
      }
      s.rev = row.rev;
      if (s.coll !== coll || !row.id.startsWith(s.prefix)) continue;
      const at = s.rows.findIndex((r) => r.id === row.id);
      if (row.deleted) {
        if (at >= 0) s.rows.splice(at, 1);
      } else if (at >= 0) s.rows[at] = { ...row };
      else s.rows.push({ ...row });
    }
  }

  private dropSnaps(acct?: string): void {
    for (const [k, s] of this.snaps) if (acct === undefined || s.acct === acct) this.snaps.delete(k);
  }

  /** 到点时刻在 (after, until] 里的行 (插件声明了 at 的集合), 所有账号, 按时刻排; 走 pdata_at_at, 读行等于返回行数。 */
  due(plugin: string, coll: string, after: number, until: number, limit: number, offset = 0): PDataDue[] {
    return this.sql
      .exec<PDataDue>("SELECT acct, id, at FROM pdata_at WHERE plugin = ? AND coll = ? AND at > ? AND at <= ? ORDER BY at, acct, id LIMIT ? OFFSET ?", plugin, coll, after, until, limit, offset)
      .toArray();
  }

  /** 某插件集合在所有账号下, body 里 fields 都有值的有效行 (一次性迁移用, 会扫整表)。 */
  allWith(plugin: string, coll: string, fields: string[]): { acct: string; item: PDataItem }[] {
    const has = fields.map(() => " AND json_extract(body, ?) IS NOT NULL").join("");
    return this.sql
      .exec<Row & { acct: string }>(`SELECT acct, id, ver, rev, updated, deleted, body FROM pdata WHERE plugin = ? AND coll = ? AND deleted = 0${has}`, plugin, coll, ...fields.map((f) => `$.${f}`))
      .toArray()
      .map((r) => ({ acct: r.acct, item: toItem(r) }));
  }

  /** 一次性迁移导入: 已有同 id 的行就跳过 (重复跑不重复写), 保留原 updated; 不受配额限制, 旧数据一条不丢。 */
  importRow(acct: string, plugin: string, coll: string, id: string, body: unknown, updated: number): boolean {
    if (this.row(acct, plugin, coll, id)) return false;
    const seq = this.seq(acct, plugin);
    const next: Row = { id, ver: 1, rev: this.maxRev(acct, plugin, seq.rev) + 1, updated, deleted: 0, body: JSON.stringify(body) };
    this.sql.exec("INSERT INTO pdata (acct, plugin, coll, id, ver, rev, updated, deleted, body) VALUES (?, ?, ?, ?, 1, ?, ?, 0, ?)", acct, plugin, coll, id, next.rev, updated, next.body);
    this.setCount(acct, plugin, seq.n + 1);
    this.keyAt(acct, plugin, coll, toItem(next));
    this.dropSnaps(acct);
    return true;
  }

  /** 卸载时选择彻底清除; rev 计数保留, 客户端看到数据消失靠 plugin_update (disabled) 全量重拉。 */
  purge(acct: string, plugin: string): number {
    this.dropSnaps(acct);
    const top = this.maxRev(acct, plugin);
    this.sql.exec("INSERT INTO pdata_seq (acct, plugin, rev, n) VALUES (?, ?, ?, 0) ON CONFLICT (acct, plugin) DO UPDATE SET rev = excluded.rev, n = 0", acct, plugin, top);
    // 清除后旧的增量都作废, 客户端下次拉到 reset 就清空本地副本
    this.sql.exec("INSERT INTO pdata_gc (acct, plugin, rev) VALUES (?, ?, ?) ON CONFLICT (acct, plugin) DO UPDATE SET rev = excluded.rev", acct, plugin, top + 1);
    if (this.ats[plugin]) this.sql.exec("DELETE FROM pdata_at WHERE acct = ? AND plugin = ?", acct, plugin);
    return this.sql.exec("DELETE FROM pdata WHERE acct = ? AND plugin = ?", acct, plugin).rowsWritten;
  }

  /** 账号删了 (#200): 这个账号在所有插件下的数据与计数都删 (不会再有客户端来拉)。 */
  dropAccount(acct: string): number {
    this.dropSnaps(acct);
    const n = this.sql.exec("DELETE FROM pdata WHERE acct = ?", acct).rowsWritten;
    this.sql.exec("DELETE FROM pdata_seq WHERE acct = ?", acct);
    this.sql.exec("DELETE FROM pdata_gc WHERE acct = ?", acct);
    this.sql.exec("DELETE FROM pdata_at WHERE acct = ?", acct);
    return n;
  }
}
