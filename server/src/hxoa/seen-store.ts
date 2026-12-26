import type { HxoaAgentActivity } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import type { Obj } from "./wire";

// 上次查看 (#628) 是从 hxoad 活动计数算出的派生态 (#1442): 存这条接入自己那台 hxoad 的 pstore, Hub 不写一行
export type HxoaSeen = { at: number; ack: number; started: string; ckpts: number; fails: number; writes: number };
type Go = (conn: string, method: string, path: string, init?: { body?: unknown }) => Promise<Obj>;

const NS = "/pstore/aioa-hxoa-seen";
// pstore 允许的最长保留 (90 天), 每次标为已看续期
const TTL_S = 7_776_000;
const BATCH = 500;
const PAGE = 1000;
// hxoad 还没有 pstore (旧版回 403/404/405) 时只记内存, 隔这么久再试
export const SEEN_RETRY_MS = 10 * 60_000;
const NO_STORE = new Set([403, 404, 405]);
// #1442 之前存 Hub 的旧表: 只读与一次性搬走, 不再写
const LEGACY = "hxoa_seen";
const LEGACY_COLS = "lane, at, ack, started, ckpts, fails, writes";
const legacyGone = new WeakSet<SqlStorage>();

/** 上次查看的基线: 没看过或这条活动重新开始了就从零算 (同 hxoa 本机面板 model.ts)。 */
export const seenBase = (a: Pick<HxoaAgentActivity, "started">, s?: HxoaSeen): HxoaSeen => (!s || s.started !== a.started ? { at: 0, ack: 0, started: a.started, ckpts: 0, fails: 0, writes: 0 } : s);

const isSeen = (v: unknown): v is HxoaSeen => {
  const o = v as Record<string, unknown> | null;
  return !!o && typeof o.started === "string" && ["at", "ack", "ckpts", "fails", "writes"].every((k) => typeof o[k] === "number");
};

/** 一个账号的上次查看: DO 内存是读写处, hxoad 是真源; hxoad 没有 pstore 时只在内存, 旧 Hub 行只读兜底。 */
/** Hub 唤醒的 init 调 (#1751): 旧已读表已搬空就删表; 还有没搬的行留到下次唤醒; 表没了时判表走 schema_ver 缓存, 0 读。 */
export function dropSeenLegacy(sql: SqlStorage): boolean {
  if (sql.exec(`SELECT name FROM pragma_table_info('${LEGACY}')`).toArray().length) {
    if (sql.exec(`SELECT 1 FROM ${LEGACY} LIMIT 1`).toArray().length) return false;
    sql.exec(`DROP TABLE IF EXISTS ${LEGACY}`);
  }
  legacyGone.add(sql);
  return true;
}

export class HxoaSeenStore {
  private readonly mem = new Map<string, Map<string, HxoaSeen>>();
  // 已和 hxoad 对上的接入; 不在里面的按 retry 时刻再试
  private readonly synced = new Set<string>();
  private readonly retry = new Map<string, number>();

  constructor(
    private readonly sql: SqlStorage,
    private readonly uid: string,
    private readonly go: Go,
    private readonly now: () => number = Date.now,
  ) {}

  private key(lane: string): string {
    return `${this.uid}/${lane}`;
  }

  private legacy(conn: string): Map<string, HxoaSeen> {
    if (legacyGone.has(this.sql)) return new Map();
    if (!this.sql.exec(`SELECT name FROM pragma_table_info('${LEGACY}')`).toArray().length) {
      legacyGone.add(this.sql);
      return new Map();
    }
    const rows = this.sql.exec<HxoaSeen & { lane: string }>(`SELECT ${LEGACY_COLS} FROM ${LEGACY} WHERE u = ? AND conn = ?`, this.uid, conn).toArray();
    return new Map(rows.map(({ lane, ...s }) => [lane, s]));
  }

  /** 旧行已进 hxoad: 删掉这条接入的; 空表由 Hub 的 init 删 (#1751), 请求里不删表。 */
  private dropLegacy(conn: string): void {
    this.sql.exec(`DELETE FROM ${LEGACY} WHERE u = ? AND conn = ?`, this.uid, conn);
  }

  private noStore(e: unknown, conn: string): boolean {
    if (!(e instanceof ApiFail) || !NO_STORE.has(e.status)) return false;
    this.retry.set(conn, this.now() + SEEN_RETRY_MS);
    return true;
  }

  private async pull(conn: string): Promise<Map<string, HxoaSeen>> {
    const q = new URLSearchParams({ prefix: this.key(""), limit: String(PAGE) });
    const b = await this.go(conn, "GET", `${NS}?${q}`);
    const out = new Map<string, HxoaSeen>();
    for (const r of Array.isArray(b.records) ? (b.records as Obj[]) : []) {
      const k = typeof r.key === "string" ? r.key.slice(this.key("").length) : "";
      if (k && isSeen(r.value)) out.set(k, r.value);
    }
    return out;
  }

  private async put(conn: string, rows: [string, HxoaSeen][]): Promise<void> {
    const at = this.now();
    for (let i = 0; i < rows.length; i += BATCH) {
      const records = rows.slice(i, i + BATCH).map(([lane, s]) => ({ key: this.key(lane), at, value: s }));
      await this.go(conn, "PUT", NS, { body: { records, ttl_s: TTL_S } });
    }
  }

  /** 和 hxoad 对一次: 拿 hxoad 的, 把内存里更新的与旧 Hub 行里 hxoad 没有的补上去, 旧行随后删掉。 */
  private async sync(conn: string): Promise<Map<string, HxoaSeen> | null> {
    try {
      const remote = await this.pull(conn);
      const old = this.legacy(conn);
      const mine = this.mem.get(conn) ?? new Map<string, HxoaSeen>();
      const up: [string, HxoaSeen][] = [...mine];
      for (const [lane, s] of old) if (!remote.has(lane) && !mine.has(lane)) up.push([lane, s]);
      if (up.length) await this.put(conn, up);
      if (old.size) this.dropLegacy(conn);
      const merged = new Map(remote);
      for (const [lane, s] of old) if (!merged.has(lane)) merged.set(lane, s);
      for (const [lane, s] of mine) merged.set(lane, s);
      this.synced.add(conn);
      this.retry.delete(conn);
      return merged;
    } catch (e) {
      if (!this.noStore(e, conn) && !(e instanceof ApiFail)) console.error("hxoa 上次查看读 hxoad 失败:", e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  /** 这台 hxoa 每个 Agent 上次查看到哪 (按 lane)。 */
  async get(conn: string): Promise<Map<string, HxoaSeen>> {
    const cur = this.mem.get(conn);
    if (cur && (this.synced.has(conn) || (this.retry.get(conn) ?? 0) > this.now())) return cur;
    if ((this.retry.get(conn) ?? 0) <= this.now()) {
      const got = await this.sync(conn);
      if (got) {
        this.mem.set(conn, got);
        return got;
      }
    }
    if (cur) return cur;
    // hxoad 没有 pstore 或此刻连不上: 旧 Hub 行只读兜底, 连不上的不缓存, 下次再问
    const fall = this.legacy(conn);
    if (this.retry.has(conn)) this.mem.set(conn, fall);
    return fall;
  }

  /**
   * 记下这些 Agent 现在的计数 (at 是 hxoa 的 now): ack 时它们的失败也算看过; 不 ack 只挪基线 (第一次打开), 失败仍开着。
   * prune: 顺手删掉这台 hxoa 已经不在活动里的 Agent。
   */
  async mark(conn: string, lanes: HxoaAgentActivity[], at: number, ack: boolean, prune = false): Promise<void> {
    const prev = await this.get(conn);
    const next = new Map(prev);
    const rows: [string, HxoaSeen][] = lanes.map((a) => [a.id, { at, ack: ack ? at : seenBase(a, prev.get(a.id)).ack, started: a.started, ckpts: a.ckpts, fails: a.fails, writes: a.writes }]);
    for (const [lane, s] of rows) next.set(lane, s);
    const keep = new Set(lanes.map((a) => a.id));
    const gone = prune ? [...prev.keys()].filter((lane) => !keep.has(lane)) : [];
    for (const lane of gone) next.delete(lane);
    this.mem.set(conn, next);
    if (!this.synced.has(conn)) return;
    try {
      if (rows.length) await this.put(conn, rows);
      for (const lane of gone) await this.go(conn, "DELETE", `${NS}?${new URLSearchParams({ key: this.key(lane) })}`);
    } catch (e) {
      if (this.noStore(e, conn)) this.synced.delete(conn);
      else console.error("hxoa 上次查看写 hxoad 失败:", e instanceof Error ? e.message : String(e));
    }
  }

  /** 接入删了或账号清除: 内存忘掉, hxoad 上这个账号的尽量删 (连不上不挡), 旧 Hub 行一并删。 */
  async forget(conn: string): Promise<void> {
    this.mem.delete(conn);
    this.synced.delete(conn);
    this.retry.delete(conn);
    await this.go(conn, "DELETE", `${NS}?${new URLSearchParams({ prefix: this.key("") })}`).catch(() => undefined);
    if (this.legacy(conn).size) this.dropLegacy(conn);
  }
}
