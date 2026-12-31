// 升级守门 (#2460): 换部署版本后第一次唤醒先记 DO 书签, 再看数据版本闸门, 过了才跑一次性迁移; 规则见 docs/deploy/upgrade.md
import type { DeployMark, DeployMarks, DeployRestoreRequest, SchemaGate } from "@hx-aioa/protocol";
import { runMigrations, type Migration } from "../migrations";
import { stable } from "../schema-ver";
import { BM_KEEP, BM_PREFIX, ERR_NO_BOOKMARK, ERR_UNKNOWN_BOOKMARK, SCHEMA_CODE, SCHEMA_KEY, SCHEMA_MIN_READER } from "./constants";

type Row = { k: string; v: string };
type Data = { v: number; min: number };
// 书签相关的三个方法 workerd (docker 部署) 与单测库可能没有
type Pitr = Partial<Pick<DurableObjectStorage, "getCurrentBookmark" | "getBookmarkForTime" | "onNextSessionRestoreBookmark">>;

const TABLE = "CREATE TABLE IF NOT EXISTS upgrade_mark (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID";
const PUT = "INSERT INTO upgrade_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v";

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** 闸门记录: 没有是 null, 解析不了或字段不对是 "corrupt" */
export function parseData(raw: string | undefined): Data | null | "corrupt" {
  if (raw === undefined) return null;
  try {
    const d = JSON.parse(raw) as Partial<Data>;
    return isNum(d.v) && isNum(d.min) ? { v: d.v, min: d.min } : "corrupt";
  } catch {
    return "corrupt";
  }
}

/** 本版代码能不能写这份数据: 数据要求的最低代码版本高于本版就是 newer */
export function gateOf(data: Data | null | "corrupt", code: number): SchemaGate {
  if (data === "corrupt") return "corrupt";
  return data && data.min > code ? "newer" : "ok";
}

export class UpgradeGuard {
  gate: SchemaGate = "ok";
  private data: Data | null | "corrupt" = null;

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly epoch: string,
    private readonly sockets: () => number,
    private readonly abort: (why: string) => void,
    private readonly code = SCHEMA_CODE,
    private readonly minReader = SCHEMA_MIN_READER,
  ) {}

  get readOnly(): boolean {
    return this.gate !== "ok";
  }

  private rows(): Row[] {
    const sql = this.storage.sql;
    sql.exec(TABLE);
    return stable<Row>(sql, "upgrade_mark", "SELECT k, v FROM upgrade_mark");
  }

  /** Hub 唤醒 init 的第一步: 记书签, 过闸门, 过了才跑一次性迁移并抬数据版本; 不过就只读, 不迁移也不改闸门记录 */
  async boot(list: readonly Migration[]): Promise<void> {
    const rows = this.rows();
    const wrote = await this.bookmark(rows);
    this.data = parseData(rows.find((r) => r.k === SCHEMA_KEY)?.v);
    this.gate = gateOf(this.data, this.code);
    if (this.readOnly) {
      console.error(`升级守门: 数据版本 ${JSON.stringify(this.data)} 要求比本版 (${this.code}) 新的代码, 本实例只读, 不跑迁移`);
      if (wrote) this.rows();
      return;
    }
    await runMigrations(this.storage.sql, list);
    const had = this.data === "corrupt" ? null : this.data;
    const next = { v: Math.max(had?.v ?? 0, this.code), min: Math.max(had?.min ?? 0, this.minReader) };
    if (had?.v !== next.v || had?.min !== next.min) this.storage.sql.exec(PUT, SCHEMA_KEY, JSON.stringify(next));
    this.data = next;
    // 这次写过就在同一次唤醒里重读一次记进 schema_ver, 之后的唤醒 0 读
    if (wrote || had?.v !== next.v || had?.min !== next.min) this.rows();
  }

  /** 只读时不跑 fn (Hub init 里建表, 删旧表那一步) */
  writable<T>(fn: () => T): T | undefined {
    return this.readOnly ? undefined : fn();
  }

  // 每个部署版本记一次, 在任何迁移之前; 拿不到书签 (workerd, 单测) 不记也不挡启动
  private async bookmark(rows: Row[]): Promise<boolean> {
    const pitr = this.storage as Pitr;
    if (!this.epoch || rows.some((r) => r.k === BM_PREFIX + this.epoch) || typeof pitr.getCurrentBookmark !== "function") return false;
    let bm: string;
    try {
      bm = await pitr.getCurrentBookmark.call(this.storage);
    } catch (e) {
      console.error("升级守门: 取书签失败, 这次部署不记", e);
      return false;
    }
    const prev = this.marksOf(rows);
    // 同一毫秒连着部署时也保持先后
    const mark: DeployMark = { ver: this.epoch, bm, at: Math.max(Date.now(), (prev[0]?.at ?? 0) + 1), code: this.code, ws: this.sockets() };
    const sql = this.storage.sql;
    sql.exec(PUT, BM_PREFIX + this.epoch, JSON.stringify(mark));
    for (const m of prev.slice(BM_KEEP - 1)) sql.exec("DELETE FROM upgrade_mark WHERE k = ?", BM_PREFIX + m.ver);
    console.log(`升级守门: 部署 ${this.epoch} 迁移前书签已记, 换版后还连着的 WebSocket ${mark.ws} 条`);
    return true;
  }

  private marksOf(rows: Row[]): DeployMark[] {
    const out: DeployMark[] = [];
    for (const r of rows) {
      if (!r.k.startsWith(BM_PREFIX)) continue;
      try {
        out.push(JSON.parse(r.v) as DeployMark);
      } catch {
        // 坏的一行不列, 也不删
      }
    }
    return out.sort((a, b) => b.at - a.at);
  }

  marks(): DeployMarks {
    const rows = this.rows();
    const data = parseData(rows.find((r) => r.k === SCHEMA_KEY)?.v);
    return { gate: this.gate, code: this.code, minReader: this.minReader, data: data === "corrupt" ? null : data, marks: this.marksOf(rows) };
  }

  /** 按记过的书签或时间点恢复本实例: 下次启动生效, 随后重置本实例; 返回恢复前的书签, 用它可以撤销这次恢复 */
  async restore(req: DeployRestoreRequest): Promise<{ bookmark: string; undo: string }> {
    const pitr = this.storage as Pitr;
    if (typeof pitr.onNextSessionRestoreBookmark !== "function") throw new Error(ERR_NO_BOOKMARK);
    let bm = req.bookmark;
    if (bm !== undefined && !this.marksOf(this.rows()).some((m) => m.bm === bm)) throw new Error(ERR_UNKNOWN_BOOKMARK);
    if (bm === undefined && isNum(req.at) && typeof pitr.getBookmarkForTime === "function") bm = await pitr.getBookmarkForTime.call(this.storage, req.at);
    if (!bm) throw new Error(ERR_UNKNOWN_BOOKMARK);
    const undo = await pitr.onNextSessionRestoreBookmark.call(this.storage, bm);
    // 先回响应, 再重置实例: 下次唤醒从书签恢复
    setTimeout(() => this.abort("按书签恢复数据"), 0);
    return { bookmark: bm, undo };
  }
}
