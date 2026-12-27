import { CLOUD_AGENT_SEND_MEDIA_MAX_BYTES, CLOUD_AGENT_SEND_MEDIA_MAX_COUNT, FILE_UPLOAD_TTL_MS, type CloudAgentSendMedia, FILE_ID_PREFIX, FILE_MAX_BYTES, type Envelope, type FileRef, type FileStoreKind, type FileDirect, type FileUsage, FILES_TOTAL_MAX_BYTES, type StorageSettings } from "@hx-aioa/protocol";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomId } from "../auth";
import type { Drive } from "./drive";
import type { UpMeta } from "./ticket";
import { ensureColumns } from "../schema";

// 一行文件算进 R2 总量的部分
type Sized = { size: number; store: FileStoreKind };

export type FileRow = {
  id: string;
  grp: string;
  name: string;
  size: number;
  mime: string;
  by: string;
  created: number;
  done: number;
  refs: number;
  store: FileStoreKind;
  ext: string | null;
  // 分片上传进行中: Drive 的上传票据, 提交后清空
  up: string | null;
  // 最近一次换下载地址的时间 (跨天才写), 冷迁移用; 没有按 created 算
  last_dl: number | null;
};

const DAY_MS = 24 * 3600_000;

// 上传后一直没被消息引用的文件, 过这么久就清掉
const ORPHAN_MS = 24 * 3600_000;
// Drive 直链 24 小时有效, 缓存一半时间, 发出去的地址至少还能用 12 小时
const LINK_CACHE_MS = 12 * 3600_000;
const LINK_TTL_MS = 24 * 3600_000;

const IMAGE_RE = /^image\//i;
const MARK_IMAGE = "[图片] ";
const MARK_FILE = "[文件] ";
// String.fromCharCode 一次展开的字节数, 免得大图撑爆参数个数
const B64_CHUNK = 0x8000;

const base64 = (u: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < u.length; i += B64_CHUNK) s += String.fromCharCode(...u.subarray(i, i + B64_CHUNK));
  return btoa(s);
};

/** 附件转成网关的 media (#691): 只收图片, 单张与张数有上限; 超限, 读不到或不是图片的不转, 正文留一行占位。 */
export async function mediaOf(files: FileStore | undefined, refs: readonly FileRef[]): Promise<{ media: CloudAgentSendMedia[]; marks: string[] }> {
  const media: CloudAgentSendMedia[] = [];
  const marks: string[] = [];
  for (const f of refs) {
    const image = IMAGE_RE.test(f.mime);
    const fits = image && media.length < CLOUD_AGENT_SEND_MEDIA_MAX_COUNT && f.size <= CLOUD_AGENT_SEND_MEDIA_MAX_BYTES;
    const bytes = fits ? await (files?.bytes(f.id) ?? Promise.resolve(null)).catch(() => null) : null;
    if (bytes && bytes.byteLength <= CLOUD_AGENT_SEND_MEDIA_MAX_BYTES) media.push({ name: f.name, mimeType: f.mime, data: base64(bytes) });
    else marks.push(`${image ? MARK_IMAGE : MARK_FILE}${f.name}`);
  }
  return { media, marks };
}

export const fileOf = (ev: Envelope | null | undefined): FileRef | undefined => (ev && ev.kind === "event" && !ev.deleted ? ev.data.file : undefined);

/** 消息引用的全部文件 id: data.file 与回合卡 (#687) 里存成群文件的附件。 */
export function fileIdsOf(ev: Envelope | null | undefined): Set<string> {
  const out = new Set<string>();
  const f = fileOf(ev);
  if (f) out.add(f.id);
  if (ev && ev.kind === "event" && !ev.deleted) for (const p of ev.data.card?.parts ?? []) if (p.type === "media") for (const m of p.media) if (m.file) out.add(m.file.id);
  return out;
}

/** Drive 里的目录: 按月分, 免得一个目录里堆太多文件。 */
export const driveDir = (now = Date.now()) => `/${new Date(now).toISOString().slice(0, 7)}`;
export const driveName = (id: string, name: string) => `${id}_${name}`;

/**
 * 文件元数据: 一行一个文件, refs 是引用它的消息数, 降到 0 就删字节。
 * 每行记自己的后端 (store) 与外部 id (ext, cfd 为 Drive 节点 id); 改存储路由只影响新文件, 老文件按自己的后端读删。
 */

// 冷迁移候选的部分索引 (#1562): 查询与建索引写同一段, SQLite 才认得
const IN_R2 = "done = 1 AND store = 'r2'";
const COLD_AT = "COALESCE(last_dl, created)";
const UPSERT = "INSERT INTO file (id, grp, name, size, mime, by, created, store, ext, done, refs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET grp = excluded.grp, name = excluded.name, size = excluded.size, mime = excluded.mime, by = excluded.by, created = excluded.created, store = excluded.store, ext = excluded.ext, done = excluded.done, refs = refs + excluded.refs";
// 预记引用 (#1884): 作用域里存的文件建行时 refs 先记 1, 消息入库的 track 认领就不再 +1; 作用域结束没被认领的退回 (成败都算)
const claimScope = new AsyncLocalStorage<Map<string, number>>();
// 主键即表 (#1893): WITHOUT ROWID 没有另一棵主键自动索引, 登记一行只写 1 行; 原来 rowid 表 + 自动索引 + file_grp + file_orphan 一条 INSERT 写 4 行
const FILE_COLS = "id, grp, name, size, mime, by, created, done, refs, store, ext, up, last_dl";
const FILE_TABLE = (t: string) =>
  `CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY, grp TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, mime TEXT NOT NULL, by TEXT NOT NULL, created INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, refs INTEGER NOT NULL DEFAULT 0, store TEXT NOT NULL DEFAULT 'r2', ext TEXT, up TEXT, last_dl INTEGER) WITHOUT ROWID`;
// 无引用候选的部分索引 (#1893): 只收 refs <= 0 的行, 建行即带引用的 (#1884) 与发出去的文件不进索引; sweep 的条件与它同一段
const LOOSE = "refs <= 0";
export const FILE_REBUILT_KEY = "file_norowid_v1";

function fileIndexes(sql: SqlStorage): void {
  // file_grp 只给清空群与一次性改群 id 用, 很少读, 每行却多写一条; file_orphan 每次 refs 变都要改
  sql.exec("DROP INDEX IF EXISTS file_grp");
  sql.exec("DROP INDEX IF EXISTS file_orphan");
  sql.exec(`CREATE INDEX IF NOT EXISTS file_loose ON file (created) WHERE ${LOOSE}`);
  // 冷迁移候选 (#1562): 只收 R2 上传完的, 按最后下载时间排; 每天清理 cron 数候选原来整表扫
  sql.exec(`CREATE INDEX IF NOT EXISTS file_cold ON file (${COLD_AT}) WHERE ${IN_R2}`);
}

/** 旧 rowid 表一次性重建成 WITHOUT ROWID (#1893, Hub 启动迁移, 调用方包事务并打标记): 一行搬一次, 索引随后重建。 */
export function rebuildFileTable(sql: SqlStorage): void {
  sql.exec(FILE_TABLE("file_v2"));
  sql.exec(`INSERT INTO file_v2 (${FILE_COLS}) SELECT ${FILE_COLS} FROM file`);
  sql.exec("DROP TABLE file");
  sql.exec("ALTER TABLE file_v2 RENAME TO file");
  fileIndexes(sql);
}

/** 套一个预记引用的作用域 (#1884); 没挂文件库的 (单测的精简内核) 照常跑。 */
export const claimFiles = <T>(files: FileStore | undefined, fn: () => Promise<T>): Promise<T> => (files ? files.claiming(fn) : fn());

export class FileStore {
  private readonly links = new Map<string, { url: string; at: number }>();
  // R2 上的总字节 (#1454): 每个实例第一次要时 SUM 一次, 之后文件增删改按已知大小当场加减; null 为没算或已作废
  private r2Total: number | null = null;
  // 客户端上传登记了还没传完的 (#1893): 不建行, 只在内存占着 R2 额度, 传完一条 INSERT 建行; 过了上传票据有效期自动不算
  private readonly reserved = new Map<string, Sized & { until: number }>();

  constructor(
    private readonly sql: SqlStorage,
    private readonly bucket: R2Bucket | undefined,
    readonly drive: Drive | undefined,
  ) {
    sql.exec(FILE_TABLE("file"));
    ensureColumns(sql, "file", [
      ["store", "TEXT NOT NULL DEFAULT 'r2'"],
      ["ext", "TEXT"],
      ["up", "TEXT"],
      ["last_dl", "INTEGER"],
    ]);
    fileIndexes(sql);
  }

  /** 有任何一个后端可用就算开了文件功能。 */
  get enabled(): boolean {
    return !!this.bucket || !!this.drive;
  }

  ready(store: FileStoreKind): boolean {
    return store === "r2" ? !!this.bucket : !!this.drive;
  }

  usage(storage: StorageSettings): FileUsage {
    const rows = this.sql.exec<{ store: FileStoreKind; b: number | null; n: number }>("SELECT store, SUM(size) AS b, COUNT(*) AS n FROM file GROUP BY store").toArray();
    const byStore = { r2: { bytes: 0, count: 0 }, cfd: { bytes: 0, count: 0 } };
    for (const r of rows) if (r.store in byStore) byStore[r.store] = { bytes: r.b ?? 0, count: r.n };
    return {
      bytes: byStore.r2.bytes + byStore.cfd.bytes,
      count: byStore.r2.count + byStore.cfd.count,
      limit: FILES_TOTAL_MAX_BYTES,
      byStore,
      ready: { r2: this.ready("r2"), cfd: this.ready("cfd") },
      storage,
    };
  }

  /** 按路由选后端; 选不出来返回 [状态码, 原因]。只在登记新文件时用。 */
  pick(size: number, s: StorageSettings): FileStoreKind | [number, string] {
    let k = size > s.threshold ? s.large : s.small;
    if (k === "off") return [413, `超过 ${Math.round(s.threshold / 1048576)} MB 的文件已关闭上传`];
    if (k === "r2" && this.r2Bytes() + size > FILES_TOTAL_MAX_BYTES) {
      if (s.onFull !== "cfd") return [507, "R2 文件总量已满, 先清理旧文件, 或在存储设置里改走 Drive"];
      k = "cfd";
    }
    if (k === "r2" && size > FILE_MAX_BYTES) return [413, `超过 ${FILE_MAX_BYTES / 1048576} MB 的文件只能分片传到 Drive, 请在存储设置里把大文件改走 Drive`];
    if (!this.ready(k)) return [503, k === "r2" ? "服务端还没绑定 R2 文件桶" : "服务端还没接入 HX-CF-Drive"];
    return k;
  }

  private r2Bytes(now = Date.now()): number {
    this.r2Total ??= this.sql.exec<{ b: number | null }>("SELECT SUM(size) AS b FROM file WHERE store = 'r2'").one().b ?? 0;
    let held = 0;
    for (const [id, r] of this.reserved) {
      if (r.until < now) this.reserved.delete(id);
      else if (r.store === "r2") held += r.size;
    }
    return this.r2Total + held;
  }

  // 一行从 old 变成 next (null 为没有这行) 时调总量; 缓存没算时不用管
  private shift(old: Sized | null, next: Sized | null): void {
    if (this.r2Total === null) return;
    this.r2Total += (next?.store === "r2" ? next.size : 0) - (old?.store === "r2" ? old.size : 0);
  }

  // 改行前的大小与后端: 缓存没算时不读
  private sized(id: string): Sized | null {
    if (this.r2Total === null) return null;
    return this.sql.exec<Sized>("SELECT size, store FROM file WHERE id = ?", id).toArray()[0] ?? null;
  }

  /** 库被整份清空 (Hub wipe) 后作废总量, 下次重新 SUM。 */
  forget(): void {
    this.r2Total = null;
  }

  /** 客户端上传前登记 (还没传完): 随机 id 不会撞上旧行。 */
  create(grp: string, name: string, size: number, mime: string, by: string, store: FileStoreKind = "r2", now = Date.now()): FileRef {
    const id = randomId(FILE_ID_PREFIX);
    this.sql.exec(UPSERT, id, grp, name, size, mime, by, now, store, null, 0, 0);
    this.shift(null, { size, store });
    return { id, name, size, mime };
  }

  /** 客户端上传登记 (#1893): 不写库, 只占内存额度; 元数据签进上传票据, 传完 done(..., meta) 一条 INSERT 建好传完的行。 */
  reserve(size: number, store: FileStoreKind, now = Date.now()): string {
    const id = randomId(FILE_ID_PREFIX);
    this.reserved.set(id, { size, store, until: now + FILE_UPLOAD_TTL_MS });
    return id;
  }

  /** 分片上传登记 (#1893): 先向 Drive 要上传票据, 再一条 INSERT 带上票据建行; 原来建行再 UPDATE up 两次写。 */
  async createChunked(grp: string, name: string, size: number, mime: string, by: string): Promise<{ file: FileRef; ticket: string; chunkSize: number; chunkCount: number }> {
    if (!this.drive) throw new Error("服务端还没接入 HX-CF-Drive");
    const id = randomId(FILE_ID_PREFIX);
    const t = await this.drive.init(await this.drive.dir(), driveName(id, name), size, mime);
    this.sql.exec("INSERT INTO file (id, grp, name, size, mime, by, created, store, up) VALUES (?, ?, ?, ?, ?, ?, ?, 'cfd', ?)", id, grp, name, size, mime, by, Date.now(), t.ticket);
    return { file: { id, name, size, mime }, ...t };
  }

  /** 字节已写好的文件一条 INSERT 登记 (#1884): 建行, 传完与作用域里预记的引用合写; 原来建行, 回报传完, 入库 +1 三次写。 */
  private settled(grp: string, name: string, size: number, mime: string, by: string, store: FileStoreKind, id: string, ext: string | null, fresh: boolean): FileRef {
    const old = fresh ? null : this.sized(id);
    const claims = claimScope.getStore();
    this.sql.exec(UPSERT, id, grp, name, size, mime, by, Date.now(), store, ext, 1, claims ? 1 : 0);
    if (claims) claims.set(id, (claims.get(id) ?? 0) + 1);
    this.shift(old, { size, store });
    return { id, name, size, mime };
  }

  /** 网盘文件发到群 (#1884): 先拿 id 起文件名复制, 复制好一条 INSERT 登记成传完的 cfd 文件; 复制不成返回 null, 不留行。 */
  async attach(grp: string, name: string, size: number, mime: string, by: string, copy: (driveName: string) => Promise<string | null>): Promise<FileRef | null> {
    const id = randomId(FILE_ID_PREFIX);
    const ext = await copy(driveName(id, name));
    return ext ? this.settled(grp, name, size, mime, by, "cfd", id, ext, true) : null;
  }

  /**
   * 作用域里 save 的文件预记一次引用, 同一作用域里消息入库的 track 认领它, 不再单写 refs + 1 (#1884);
   * 结束时 (成败都算) 没被认领的退回, 和改前一样留给每天的 sweep。套在外层作用域里就并进外层。
   */
  async claiming<T>(fn: () => Promise<T>): Promise<T> {
    if (claimScope.getStore()) return fn();
    const claims = new Map<string, number>();
    try {
      return await claimScope.run(claims, fn);
    } finally {
      for (const [id, n] of claims) this.sql.exec("UPDATE file SET refs = refs - ? WHERE id = ?", n, id);
      claims.clear();
    }
  }

  row(id: string): FileRow | null {
    return this.sql.exec<FileRow>("SELECT * FROM file WHERE id = ?", id).toArray()[0] ?? null;
  }

  ref(id: string): FileRef | null {
    const r = this.row(id);
    return r?.done ? { id: r.id, name: r.name, size: r.size, mime: r.mime } : null;
  }

  /** 服务端自己产生的内容 (如邮件原文, 云 Agent 回复里的图片), 按路由选后端直接写, 不走上传票据。选不出后端返回 null。 */
  async save(grp: string, name: string, body: string | Uint8Array, mime: string, by: string, storage: StorageSettings, id?: string): Promise<FileRef | null> {
    const size = typeof body === "string" ? new TextEncoder().encode(body).length : body.byteLength;
    const k = this.pick(size, storage);
    if (Array.isArray(k)) return null;
    // 先写字节再一条 INSERT 建好传完的行 (#1884); 建行失败把刚写的字节删掉, 不留没有行的字节
    const fid = id ?? randomId(FILE_ID_PREFIX);
    if (k === "cfd") {
      const drive = this.drive as Drive;
      const n = await drive.upload(await drive.dir(), driveName(fid, name), size, mime, typeof body === "string" ? body : new Response(body).body!);
      return this.keep(() => this.settled(grp, name, n.size, mime, by, k, fid, n.id, !id), () => drive.remove(n.id));
    }
    const bucket = this.bucket as R2Bucket;
    const obj = await bucket.put(fid, body, { httpMetadata: { contentType: mime } });
    return this.keep(() => this.settled(grp, name, obj.size, mime, by, k, fid, null, !id), () => bucket.delete(fid));
  }

  private async keep(row: () => FileRef, undo: () => Promise<unknown>): Promise<FileRef> {
    try {
      return row();
    } catch (e) {
      await undo().catch(() => undefined);
      throw e;
    }
  }

  /** R2 上的字节 (存到网盘时服务端直接转给 Drive, #157); 没有返回 null。 */
  async r2Body(id: string): Promise<R2ObjectBody | null> {
    return (await this.bucket?.get(id)) ?? null;
  }

  async text(id: string): Promise<string | null> {
    const r = this.row(id);
    if (!r?.done) return null;
    if (r.store === "cfd") return r.ext && this.drive ? this.drive.text(r.ext) : null;
    return (await this.bucket?.get(id))?.text() ?? null;
  }

  /** 整个文件的字节 (@ 转给云 Agent 带图, #691); 没传完或后端不在返回 null。 */
  async bytes(id: string): Promise<Uint8Array | null> {
    const r = this.row(id);
    if (!r?.done) return null;
    if (r.store === "cfd") return r.ext && this.drive ? new Uint8Array(await (await this.drive.open(r.ext)).arrayBuffer()) : null;
    const o = await this.bucket?.get(id);
    return o ? new Uint8Array(await o.arrayBuffer()) : null;
  }

  /** 下载地址: cfd 向 Drive 要签名直链 (缓存 12 小时); r2 返回 null, 由调用方签本站票据。 */
  async driveLink(r: FileRow, now = Date.now()): Promise<{ url: string; expires: number } | null> {
    if (r.store !== "cfd") return null;
    if (!r.ext || !this.drive) throw new Error("服务端还没接入 HX-CF-Drive");
    const hit = this.links.get(r.id);
    if (hit && now - hit.at < LINK_CACHE_MS) return { url: hit.url, expires: hit.at + LINK_TTL_MS };
    const url = await this.drive.link(r.ext, LINK_TTL_MS / 1000);
    this.links.set(r.id, { url, at: now });
    return { url, expires: now + LINK_TTL_MS };
  }

  /** 分片上传完成: 把回执交给 Drive, 记下节点。行已被删时把 Drive 里刚建的文件删掉, 返回 null。 */
  async commit(id: string, receipts: string[]): Promise<FileRef | null> {
    const r = this.row(id);
    if (!r?.up || !this.drive) return null;
    const node = await this.drive.commit(r.up, receipts);
    // 传完与清票据一条 UPDATE (#1893)
    if (this.sql.exec("UPDATE file SET done = 1, size = ?, ext = ?, up = NULL WHERE id = ?", node.size, node.id, id).rowsWritten === 0) {
      await this.drive.remove(node.id);
      return null;
    }
    return { id, name: r.name, size: node.size, mime: r.mime };
  }

  /** 换下载地址时记一下, 一天最多写一次。 */
  touch(id: string, now = Date.now()): void {
    this.sql.exec("UPDATE file SET last_dl = ? WHERE id = ? AND COALESCE(last_dl, created) < ?", now, id, now - DAY_MS);
  }

  /**
   * 迁移候选: 已传完, 不在目标后端, 不在 skip 里; 搬回 R2 只要 95 MB 以内的; coldDays 大于 0 时只要这么多天没下载过的。
   * 返回候选的前 limit 个与总数。
   */
  candidates(to: FileStoreKind, coldDays: number, skip: string[], limit: number, now = Date.now()): { rows: FileRow[]; total: number } {
    // 冷迁移只搬到 Drive: 不在 Drive 就是在 R2 (FILE_STORES 只有这两个), 写成部分索引的条件好走 file_cold
    const cold = to === "cfd" && coldDays > 0;
    const where = cold ? [IN_R2, "id NOT IN (SELECT value FROM json_each(?))"] : ["done = 1", "store != ?", "id NOT IN (SELECT value FROM json_each(?))"];
    const args: unknown[] = cold ? [JSON.stringify(skip)] : [to, JSON.stringify(skip)];
    if (to === "r2") {
      where.push("size <= ?");
      args.push(FILE_MAX_BYTES);
    }
    if (coldDays > 0) {
      where.push(`${COLD_AT} < ?`);
      args.push(now - coldDays * DAY_MS);
    }
    const w = where.join(" AND ");
    const from = cold ? "file INDEXED BY file_cold" : "file";
    const total = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${from} WHERE ${w}`, ...args).one().n;
    const rows = limit > 0 ? this.sql.exec<FileRow>(`SELECT * FROM ${from} WHERE ${w} ORDER BY created LIMIT ?`, ...args, limit).toArray() : [];
    return { rows, total };
  }

  /** 搬回 R2 时不搬的 (超过 95 MB) 有多少。 */
  tooBigForR2(): number {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM file WHERE done = 1 AND store != 'r2' AND size > ?", FILE_MAX_BYTES).one().n;
  }

  /**
   * 把一个文件搬到另一个后端: 先写新后端, 再一次 UPDATE 改 store / ext, 最后删旧字节。
   * 搬的过程中文件被删了 (UPDATE 没改到行) 就把新写的删掉。旧地址随之失效, 客户端换一次地址即可。
   */
  async move(r: FileRow, to: FileStoreKind): Promise<void> {
    if (r.store === to) return;
    if (to === "cfd") {
      if (!this.drive || !this.bucket) throw new Error("R2 或 Drive 没接入");
      const obj = await this.bucket.get(r.id);
      if (!obj) throw new Error("R2 里没有这个文件");
      const node = await this.drive.upload(await this.drive.dir(), driveName(r.id, r.name), obj.size, obj.httpMetadata?.contentType ?? r.mime, obj.body);
      if (this.sql.exec("UPDATE file SET store = 'cfd', ext = ? WHERE id = ? AND store = 'r2'", node.id, r.id).rowsWritten === 0) {
        await this.drive.remove(node.id);
        return;
      }
      // 后台搬迁, 少见: 作废重算, 不靠手上那行的大小
      this.forget();
      await this.bucket.delete(r.id);
    } else {
      if (!this.drive || !this.bucket || !r.ext) throw new Error("R2 或 Drive 没接入");
      if (r.size > FILE_MAX_BYTES) throw new Error("超过 95 MB 的文件不搬回 R2");
      if (this.r2Bytes() + r.size > FILES_TOTAL_MAX_BYTES) throw new Error("R2 文件总量已满");
      const res = await this.drive.open(r.ext);
      const len = Number(res.headers.get("content-length"));
      if (!res.body || !Number.isFinite(len)) throw new Error("Drive 没有返回文件长度");
      const fixed = new FixedLengthStream(len);
      void res.body.pipeTo(fixed.writable).catch(() => undefined);
      await this.bucket.put(r.id, fixed.readable, { httpMetadata: { contentType: r.mime } });
      if (this.sql.exec("UPDATE file SET store = 'r2', ext = NULL WHERE id = ? AND store = 'cfd'", r.id).rowsWritten === 0) {
        await this.bucket.delete(r.id);
        return;
      }
      this.forget();
      // 删旧的失败时文件已经在 R2 了, 错误照常抛出计入失败数; 留下的 Drive 节点在 Drive 后台 /aioa 下能看到
      await this.drive.remove(r.ext);
    }
    this.links.delete(r.id);
  }

  /** Drive 文件的分片清单 (TG 直连用)。 */
  async manifest(ext: string): Promise<FileDirect> {
    if (!this.drive) throw new Error("服务端还没接入 HX-CF-Drive");
    return this.drive.manifest(ext);
  }

  /**
   * 字节写完后回报: 以后端实际大小为准; cfd 同时记下 Drive 节点 id。行已被删返回 false。
   * 带票据里的登记元数据 (#1893) 时登记时没建行, 这里一条 INSERT 建好传完的行 (引用 0, 发消息时 track 再 +1)。
   */
  done(id: string, size: number, ext?: string, meta?: UpMeta & { store: FileStoreKind }): boolean {
    if (meta) {
      const old = this.sized(id);
      this.reserved.delete(id);
      this.sql.exec(UPSERT, id, meta.grp, meta.name, size, meta.mime, meta.by, Date.now(), meta.store, ext ?? null, 1, 0);
      this.shift(old, { size, store: meta.store });
      return true;
    }
    const old = this.sized(id);
    const ok = this.sql.exec("UPDATE file SET done = 1, size = ?, ext = COALESCE(?, ext) WHERE id = ?", size, ext ?? null, id).rowsWritten > 0;
    if (ok && old) this.shift(old, { size, store: old.store });
    return ok;
  }

  /** 消息入库 / 撤回 / 原地更新后调整引用: 新版本多出的 +1, 旧版本有而新版本没有的 -1。 */
  async track(prev: Envelope | null | undefined, next: Envelope): Promise<void> {
    const before = fileIdsOf(prev);
    const after = fileIdsOf(next);
    const claims = claimScope.getStore();
    for (const b of after) {
      if (before.has(b)) continue;
      const n = claims?.get(b);
      if (n) n > 1 ? claims!.set(b, n - 1) : claims!.delete(b);
      else this.sql.exec("UPDATE file SET refs = refs + 1 WHERE id = ?", b);
    }
    for (const a of before) {
      if (after.has(a)) continue;
      this.sql.exec("UPDATE file SET refs = refs - 1 WHERE id = ?", a);
      const r = this.row(a);
      if (r && r.refs <= 0) await this.remove(a);
    }
  }

  async remove(id: string): Promise<void> {
    await this.drop(this.sql.exec<FileRow>("SELECT * FROM file WHERE id = ?", id).toArray());
  }

  /** 清空群: 群里上传的文件一并删除。 */
  async dropGroup(grp: string): Promise<number> {
    return this.drop(this.sql.exec<FileRow>("SELECT * FROM file WHERE grp = ?", grp).toArray());
  }

  /** 定时清理: 没被任何消息引用且超过一天的 (上传失败, 传了没发, 上次 Drive 没删成功的)。 */
  async sweep(now = Date.now()): Promise<number> {
    return this.drop(this.sql.exec<FileRow>(`SELECT * FROM file WHERE ${LOOSE} AND created < ?`, now - ORPHAN_MS).toArray());
  }

  /**
   * 删字节再删行。R2 批量删; Drive 逐个删 (当场删 TG 消息), 删失败的行保留,
   * 改成未完成且无引用, 发不出去, 也换不了地址, 由每天的 sweep 重试。返回删掉的行数。
   */
  private async drop(rows: FileRow[]): Promise<number> {
    if (!rows.length) return 0;
    const gone: string[] = [];
    const r2 = rows.filter((r) => r.store !== "cfd").map((r) => r.id);
    if (r2.length) {
      await this.bucket?.delete(r2);
      gone.push(...r2);
    }
    for (const r of rows.filter((x) => x.store === "cfd")) {
      this.links.delete(r.id);
      if (!r.ext) {
        gone.push(r.id);
        continue;
      }
      try {
        if (!this.drive) throw new Error("no drive");
        await this.drive.remove(r.ext);
        gone.push(r.id);
      } catch {
        this.sql.exec("UPDATE file SET done = 0, refs = 0, created = MIN(created, ?) WHERE id = ?", Date.now() - ORPHAN_MS - 1, r.id);
      }
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of gone) if (this.sql.exec("DELETE FROM file WHERE id = ?", id).rowsWritten > 0) this.shift(byId.get(id) ?? null, null);
    return gone.length;
  }
}
