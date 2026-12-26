import { evCursor, TOPIC_END_SUFFIX, TOPIC_KEY_PREFIX, type Envelope, type EventData, type Kind } from "@hx-aioa/protocol";

// 回合卡落定原地写与游标增量 (#1463, 拆自 store.ts): 落定时 seq 不变 (位置与引用不动), 从 ev 的自增序列取下一个号记进 rev;
// 增量读并上 rev > 游标的旧行, 游标按 evCursor = max(seq, rev)。查询带上同一句条件 SQLite 才认 ev_rev 这个部分索引
const HAS_REV = "rev IS NOT NULL";
export const REV_INDEX = `CREATE INDEX IF NOT EXISTS ev_rev ON ev (rev) WHERE ${HAS_REV}`;
// 按群的原地落定 (#1630): 按游标增量读一个群原来走 ev_rev 读 "rev 在游标之后" 的全部群的行再回表看群, 冷实例 (内存落定记录起点之前的游标) 一次扫几千行只回十几行;
// 这里按 (grp, rev, seq) 只扫本群 rev 在游标之后的, seq 条件在索引里判, 命中才回表取正文。部分索引只含落定过的行, 建一次扫一遍 ev
export const GRP_REV_INDEX = `CREATE INDEX IF NOT EXISTS ev_grp_rev ON ev (grp, rev, seq) WHERE ${HAS_REV} AND grp IS NOT NULL`;

type Row = { seq: number; body: string };
export type RevPage = { rows: Envelope[]; full: boolean };

/**
 * 库里这行还是 going, 没撤回, 群, 议题, 去重键, cid 都没变时, 一条 UPDATE 换正文并记 rev; seq 与列 ts 不变 (正文里的 ts 是落定时间)。
 * rev 取 max(序列, hi) + 1, hi 是已发出还没被序列盖住的最大 rev (#22729): 不再手抬 sqlite_sequence, 下一次插入按 insertEv 显式取号, 合进插入本来就写的那次序列。
 * 行写: ev 1 + ev_rev 1。没命中返回 null。
 */
export function settleRow(sql: SqlStorage, ev: Envelope, grp: string | null, dedupe: string | null, strip: (ev: Envelope) => string, hi: number): Envelope | null {
  const next = sql.exec<{ n: number }>(NEXT_REV, hi).toArray()[0]?.n;
  return next ? settleAs(sql, { ...ev, rev: next } as Envelope, grp, dedupe, strip) : null;
}

const NEXT_REV = "SELECT MAX(seq, ?) + 1 AS n FROM sqlite_sequence WHERE name = 'ev'";
const GOING_ROW = "id = ? AND grp IS ? AND topic IS ? AND dedupe IS ? AND cid IS ? AND gone IS NULL AND json_extract(body, '$.data.card.state') = 'going'";

// 按已取好的 rev 原地写 (saved 带 rev); 没命中返回 null
function settleAs(sql: SqlStorage, saved: Envelope, grp: string | null, dedupe: string | null, strip: (ev: Envelope) => string): Envelope | null {
  const hit = sql.exec<{ seq: number }>(`UPDATE ev SET body = ?, rev = ? WHERE ${GOING_ROW} RETURNING seq`, strip(saved), saved.rev!, saved.id, grp, saved.topic ?? null, dedupe, saved.cid ?? null).toArray();
  return hit.length ? ({ ...saved, seq: hit[0]!.seq } as Envelope) : null;
}

type Late = { ev: Envelope; grp: string | null; dedupe: string | null };
/**
 * 推迟的原地落定 (#1861): 一段 (桥接回合落定到发完回执) 里落定先只判命中, 取号 (同 settleRow), 不写库; 段里同一张卡又被覆盖 (回执并进卡换新 seq, put 删旧插新) 时这次 UPDATE 不再进库,
 * 段末没被盖掉的按取好的 rev 照写。读与帧由调用方照落定时一样处理 (内存叠上落定版), 只有那条 UPDATE 推后或省掉。
 */
export class LateSettles {
  private readonly rows = new Map<string, Late>();
  private depth = 0;

  get on(): boolean {
    return this.depth > 0;
  }

  /** 同 settleRow 的命中与取号, 不写; 这张卡在段里已落定过 (库里仍是 going) 当没命中。 */
  probe(sql: SqlStorage, ev: Envelope, grp: string | null, dedupe: string | null, hi: number): Envelope | null {
    if (this.rows.has(ev.id)) return null;
    const r = sql.exec<{ seq: number; n: number }>(`SELECT seq, (${NEXT_REV}) AS n FROM ev WHERE ${GOING_ROW}`, hi, ev.id, grp, ev.topic ?? null, dedupe, ev.cid ?? null).toArray()[0];
    if (!r?.n) return null;
    const saved = { ...ev, seq: r.seq, rev: r.n } as Envelope;
    this.rows.set(ev.id, { ev: saved, grp, dedupe });
    return saved;
  }

  /** 这张卡被整条覆盖 (put): 推迟的落定不用再写。 */
  drop(id: string): void {
    this.rows.delete(id);
  }

  /** 段内跑 fn; 最外层出段时把剩下的照写 (flush), 出错也写。 */
  async run<T>(fn: () => Promise<T>, flush: () => void): Promise<T> {
    this.depth += 1;
    try {
      return await fn();
    } finally {
      this.depth -= 1;
      if (!this.depth) flush();
    }
  }

  /** 剩下的按取好的 rev 照写 (段末, 或段里别的改写之前); 返回这些卡的 id。 */
  flush(sql: SqlStorage, strip: (ev: Envelope) => string): string[] {
    const all = [...this.rows.values()];
    this.rows.clear();
    for (const r of all) settleAs(sql, r.ev, r.grp, r.dedupe, strip);
    return all.map((r) => r.ev.id);
  }
}

const INSERT_COLS = "id, ts, kind, dedupe, body, grp, gone, cid, topic";
const INSERT_SQL = `INSERT INTO ev (${INSERT_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq`;
// 有没盖住的 rev 时显式取号 (#22729): 比序列与 rev 都大, AUTOINCREMENT 照常把序列推到它 (插入本来就写序列, 不多一行)
const INSERT_ABOVE_SQL = `INSERT INTO ev (seq, ${INSERT_COLS}) VALUES ((SELECT MAX(seq, ?) + 1 FROM sqlite_sequence WHERE name = 'ev'), ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq`;

/** 插一行 ev 返回 seq; hi 是已发出还没被序列盖住的最大 rev (没有为 0), 新行的 seq 一定比它大。 */
export function insertEv(sql: SqlStorage, hi: number, cols: unknown[]): number {
  return (hi ? sql.exec<{ seq: number }>(INSERT_ABOVE_SQL, hi, ...cols) : sql.exec<{ seq: number }>(INSERT_SQL, ...cols)).one().seq;
}

/** rev 在游标之后且 seq 不在之后的 (seq 之后的已在主查询里), 走 ev_rev。 */
export function revRows(sql: SqlStorage, since: number, limit: number, more: string, binds: unknown[], parse: (r: Row) => Envelope): RevPage {
  const rows = sql.exec<Row>(`SELECT seq, body FROM ev INDEXED BY ev_rev WHERE ${HAS_REV} AND rev > ? AND seq <= ?${more} ORDER BY rev LIMIT ?`, since, since, ...binds, limit).toArray();
  return { rows: rows.map(parse), full: rows.length >= limit };
}

/** 同 revRows 限一个群 (#1630): 走 ev_grp_rev, 只扫本群; more 只能是群流条件 (topic IS NULL)。 */
export function revRowsIn(sql: SqlStorage, grp: string, since: number, limit: number, more: string, parse: (r: Row) => Envelope): RevPage {
  const rows = sql.exec<Row>(`SELECT seq, body FROM ev INDEXED BY ev_grp_rev WHERE ${HAS_REV} AND grp = ? AND rev > ? AND seq <= ?${more} ORDER BY rev LIMIT ?`, grp, since, since, limit).toArray();
  return { rows: rows.map(parse), full: rows.length >= limit };
}

/** 最大的 rev, 没有为 0 (走 ev_rev, 1 行读)。 */
export const maxRev = (sql: SqlStorage): number => sql.exec<{ m: number | null }>(`SELECT MAX(rev) AS m FROM ev INDEXED BY ev_rev WHERE ${HAS_REV}`).one().m ?? 0;

/**
 * 两路增量合成一页: main 是 seq 之后的 (按 seq, 最多 limit), rev 是原地落定过的旧行 (按 rev)。按 evCursor 排序;
 * 哪一路取满了, 游标超过它末项的就可能漏了中间的, 截掉, 下一页再取。
 */
export function mergeCursor(main: Envelope[], rev: RevPage, limit: number): Envelope[] {
  if (!rev.rows.length) return main;
  let cut = Number.MAX_SAFE_INTEGER;
  if (main.length >= limit) cut = Math.min(cut, main.at(-1)!.seq);
  if (rev.full) cut = Math.min(cut, evCursor(rev.rows.at(-1)!));
  const ids = new Set(main.map((e) => e.id));
  const all = [...main, ...rev.rows.filter((e) => !ids.has(e.id))].sort((a, b) => evCursor(a) - evCursor(b));
  return all.filter((e) => evCursor(e) <= cut).slice(0, limit);
}

/**
 * 按 seq 在 ev 内存尾巴里找 (#1546, EventStore.bySeq 用): 尾巴按 seq 升序 (put 追加更大的 seq, 原地改不动 seq), 跟着每处写 ev 走 (put, 原地改, 清群与清墓碑作废),
 * seq 不小于尾巴第一条时尾巴就是库里这段的全部行, 找不到即库里没这行; 二分。
 */
export function tailAt(t: readonly Envelope[], seq: number): Envelope | null {
  let lo = 0;
  let hi = t.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = t[mid]!.seq;
    if (s === seq) return structuredClone(t[mid]!); // 调用方改返回值不污染尾巴, 同原来每次读库给新对象
    if (s < seq) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

// 内存里最多记多少条原地落定; 超了丢最早的, 起点跟着往后挪 (更早的游标回库里读)
const REV_LOG_MAX = 5000;
type RevMark = { seq: number; rev: number; grp: string | null; topic: boolean };

/**
 * 原地落定记在内存 (#1552): 按游标增量读群 (inChannelSince) 原来每次走 ev_rev 读 "rev 在游标之后且 seq 不在之后" 的全部群的行再按群筛,
 * 一次读几十行别的群的回合卡。这里记实例起点 (第一次用时库里最大的 rev, 1 行读) 之后每次原地落定的 (seq, rev, 群, 是否议题行), rev 递增;
 * 游标不早于起点时先按群与议题在内存筛, 再按 seq 取行 (多半在尾巴里, 不读库), 删掉的行取不到就跳过 (库里也查不到)。游标早于起点照旧读库。
 */
export class RevLog {
  private from: number | null = null;
  private list: RevMark[] = [];

  add(ev: Envelope, grp: string | null): void {
    if (this.from === null || ev.rev === undefined) return; // 还没起点: 起点读库时已含这一条
    this.list.push({ seq: ev.seq, rev: ev.rev, grp, topic: ev.topic != null });
    if (this.list.length > REV_LOG_MAX) this.from = this.list.shift()!.rev;
  }

  /** 同 revRows (群 grp, null 为全部群; groupOnly 只要群流; kind 只要这类): 游标早于起点返回 null, 调用方读库。 */
  rows(sql: SqlStorage, since: number, limit: number, grp: string | null, groupOnly: boolean, bySeq: (seq: number) => Envelope | null, kind?: Kind): RevPage | null {
    this.from ??= maxRev(sql);
    if (since < this.from) return null;
    const rows: Envelope[] = [];
    for (const m of this.list) {
      if (rows.length >= limit) break;
      if (m.rev <= since || m.seq > since || (grp !== null && m.grp !== grp) || (groupOnly && m.topic)) continue;
      const ev = bySeq(m.seq);
      if (ev && (!kind || ev.kind === kind)) rows.push(ev);
    }
    return { rows, full: rows.length >= limit };
  }
}

/**
 * 群里 before 之前最新的 limit 条 (升序), 尾巴里够数才答 (#1553): 尾巴是 ev 按 seq 的连续后缀 (入库, 覆盖, 原地改与删都跟着改, 清群与清理整个丢掉),
 * 尾巴里这个群在 before 之前已有 limit 条, 它们就是库里按 seq 倒序取的那 limit 条; 不够返回 null, 调用方照旧读库。给拷贝, 调用方改不到尾巴。
 */
export function tailBefore(t: readonly Envelope[] | null, grp: string, before: number, limit: number, streamOnly: boolean, groupOf: (e: Envelope) => string | null): Envelope[] | null {
  if (!t?.length || limit <= 0 || limit > t.length) return null;
  const out: Envelope[] = [];
  for (let i = t.length - 1; i >= 0 && out.length < limit; i--) {
    const e = t[i]!;
    if (e.seq < before && groupOf(e) === grp && (!streamOnly || e.topic == null)) out.push(e);
  }
  return out.length < limit ? null : out.reverse().map((e) => structuredClone(e));
}

/**
 * 议题里 before 之前最新的 limit 条 (升序), 尾巴答得了才答 (#1630): 尾巴里够 limit 条就是库里按 seq 倒序取的那些;
 * 不够时尾巴起点不晚于议题根 (议题号就是根卡的 seq, 议题里的行 seq 都比它大) 说明议题的行全在尾巴里, 也照答; 否则返回 null, 调用方读库。给拷贝。
 */
export function tailTopicBefore(t: readonly Envelope[] | null, topic: number, before: number, limit: number): Envelope[] | null {
  if (!t?.length || limit <= 0) return null;
  const out: Envelope[] = [];
  for (let i = t.length - 1; i >= 0 && out.length < limit; i--) {
    const e = t[i]!;
    if (e.seq < before && e.topic === topic) out.push(e);
  }
  if (out.length < limit && t[0]!.seq > topic + 1) return null;
  return out.reverse().map((e) => structuredClone(e));
}

/**
 * 全部群 seq 之后最早的 limit 条 (升序, 同 since 的主查询; kind 只要这类), 尾巴盖住游标之后的全部行才答 (#1587): 尾巴是 ev 按 seq 的连续后缀,
 * seq 不早于尾巴第一条的前一号时库里 seq 之后的行都在尾巴里; 否则 (没尾巴, 空尾巴, 游标早于尾巴) 返回 null, 调用方照旧读库。给拷贝。
 */
export function tailSince(t: readonly Envelope[] | null, seq: number, limit: number, kind?: Kind): Envelope[] | null {
  if (!t?.length || seq < t[0]!.seq - 1) return null;
  const out: Envelope[] = [];
  for (const e of t) {
    if (out.length >= limit) break;
    if (e.seq > seq && (!kind || e.kind === kind)) out.push(structuredClone(e));
  }
  return out;
}

/** 群 grp 里 seq 在 since 之后最早的 limit 条 (升序, 同 inChannel 读库), 尾巴盖得住 since 才答 (#1794 第四片); streamOnly 只要群流。给拷贝。 */
export function tailSinceIn(t: readonly Envelope[] | null, grp: string, since: number, limit: number, streamOnly: boolean, groupOf: (e: Envelope) => string | null): Envelope[] | null {
  if (!t?.length || limit <= 0 || since < t[0]!.seq - 1) return null;
  const out: Envelope[] = [];
  for (const e of t) {
    if (out.length >= limit) break;
    if (e.seq > since && groupOf(e) === grp && (!streamOnly || e.topic == null)) out.push(structuredClone(e));
  }
  return out;
}

/**
 * 每群群流与每个议题最新一页的内存记忆 (#1741): 全局尾巴盖不住的群, 读副本作废后回落每次按页读库; 读库取到的最新一页 (按 seq 倒序 n 条, 不足 n 条就是全部) 记住,
 * 新入库的行 (seq 一定最大) 追加到所在那页尾; 覆盖删旧行, 原地改, 按预留号插旧位置只作废那一页, 清群与清墓碑全丢。答的与读库逐条相同, 给拷贝。
 */
// 内存上限: 页数与总行数 (约全局尾巴的几倍), 超了整份清掉重记
const PAGES_MAX = 256;
const PAGE_ROWS_MAX = 2000;
type Page = { rows: Envelope[]; n: number; all: boolean };
type At = { grp: string | null; topic?: number | null | undefined };
const pageKeys = (e: At): string[] => (e.topic != null ? [`t:${e.topic}`] : e.grp !== null ? [`g:${e.grp}`] : []);
export const pageRoom = (grp: string): string => `g:${grp}`;
export const pageTopic = (topic: number): string => `t:${topic}`;

export class PageMemo {
  private readonly m = new Map<string, Page>();
  private rows = 0;

  /** 记住的页里 before 之前最新的 limit 条 (升序); 不够且不是全部返回 null。 */
  before(key: string, before: number, limit: number): Envelope[] | null {
    const p = this.m.get(key);
    if (!p || limit <= 0) return null;
    const out = p.rows.filter((e) => e.seq < before);
    return out.length < limit && !p.all ? null : out.slice(-limit).map((e) => structuredClone(e));
  }

  /** 先答记住的; 答不了读库 (load, 升序), 读的是最新一页 (before 为最大) 就记住。 */
  read(key: string, before: number, limit: number, load: () => Envelope[]): Envelope[] {
    const hit = this.before(key, before, limit);
    if (hit) return hit;
    const rows = load();
    if (before === Number.MAX_SAFE_INTEGER) this.fill(key, rows, limit);
    return rows;
  }

  private fill(key: string, rows: readonly Envelope[], n: number): void {
    this.remove(key);
    if (this.m.size >= PAGES_MAX || this.rows + rows.length > PAGE_ROWS_MAX) this.clear();
    this.m.set(key, { rows: rows.map((e) => structuredClone(e)), n, all: rows.length < n });
    this.rows += rows.length;
  }

  /** 入库一行 (row 是读库会读出的那一版): 覆盖掉的旧行所在页作废, 新行追加到所在页尾。 */
  put(row: Envelope, grp: string | null, old?: At): void {
    if (old) this.drop(old);
    for (const k of pageKeys({ grp, topic: row.topic })) {
      const p = this.m.get(k);
      if (!p) continue;
      p.rows.push(structuredClone(row));
      if (p.rows.length > p.n) (p.rows.shift(), (p.all = false));
      else if (++this.rows > PAGE_ROWS_MAX) this.clear();
    }
  }

  /** 原地改或插到旧位置: 那一页作废。 */
  drop(e: At): void {
    for (const k of pageKeys(e)) this.remove(k);
  }

  private remove(key: string): void {
    this.rows -= this.m.get(key)?.rows.length ?? 0;
    this.m.delete(key);
  }

  clear(): void {
    this.m.clear();
    this.rows = 0;
  }
}

// 搜索扫过的群流段 (#1606): 一个群 [lo, hi) 之间的群流行 (不含议题行) 全在 rows (升序); start 为真时 lo 之下再没有行。
// 新消息的 seq 都比库里最大的大, 落在 hi 之外, 不影响已记的段; 改过的行 (删旧插新, 原地改) 由 EventStore 写入时同步, 清群与清墓碑整份作废。
export type Run = { lo: number; hi: number; rows: Envelope[]; start: boolean };
/** 读库: 群 room 群流里 from <= seq < before 最新的 limit 行, 升序。 */
export type RangeRead = (room: string, from: number, before: number, limit: number, why: ScanWhy) => Envelope[];
/** 读库的原因 (#1794 第五片, 语句尾注明, 计量里分得开): new 段外新行, old 段下往旧补, cold 本实例第一次扫这个群 (内存与边缘都没有), evict / forget / drop 段被淘汰 / 作废后重扫, past 比段还旧的一页。 */
export type ScanWhy = "new" | "old" | "cold" | "evict" | "forget" | "drop" | "past";

/** 按 seq 插进升序的行; 同号已在就换成新版。 */
export function insertBySeq(rows: Envelope[], ev: Envelope): void {
  let i = rows.length;
  while (i > 0 && rows[i - 1]!.seq > ev.seq) i--;
  if (i > 0 && rows[i - 1]!.seq === ev.seq) rows[i - 1] = ev;
  else rows.splice(i, 0, ev);
}

const ROOM_ROWS_MAX = 2400; // 一次搜索每群最多扫 2000 行 (CTX_SEARCH_SCAN), 留一页余量
const ROWS_MAX = 8000; // 全部群合计, 超了按最久没用的群丢
const ROOMS_MAX = 32;

export class ScanRuns {
  private readonly runs = new Map<string, Run>();
  private total = 0;
  private readonly lost = new Map<string, ScanWhy>(); // 段为什么不在了 (#1794 第五片 计量)
  private dropped = false;
  onChange: (room: string, run: Run) => void = () => undefined; // 段的内容变了 (#1687 回存边缘)
  onEvict: (room: string) => void = () => undefined;

  has(room: string): boolean {
    return this.runs.has(room);
  }

  /** 接上边缘存的段 (#1687), 内容同读库, 不回存。 */
  install(room: string, run: Run): void {
    this.total += run.rows.length;
    this.touch(room, run);
  }

  forget(room: string): void {
    const r = this.runs.get(room);
    if (r) (this.runs.delete(room), (this.total -= r.rows.length), this.lost.set(room, "forget"));
  }

  /** 同 groupBefore(room, before, limit, true): 段里够数直接答, 不够只读段外缺的那一截 (比段新的, 比段旧的), 读到的并进段。给拷贝。 */
  read(room: string, before: number, limit: number, db: RangeRead): Envelope[] {
    if (limit <= 0) return [];
    let r = this.runs.get(room);
    let changed = false;
    let head = false; // 段已接到群里最新一条: before 是 MAX 也算在段内
    if (r && before > r.hi) {
      // 段之后到 before 之间的行一次读全并进段 (#1794 第五片): 原来只读一页, 页满就不并, 段顶停在原处, 之后每次搜索都把这截新行重读一遍;
      // 这截不少于 ROOM_ROWS_MAX 行说明段太旧 (一次搜索每群最多扫 2000 行, 碰不到它), 这截换成新段
      const newer = db(room, r.hi, before, ROOM_ROWS_MAX, "new");
      const hi = before === Number.MAX_SAFE_INTEGER ? Math.max(r.hi, (newer.at(-1)?.seq ?? r.hi - 1) + 1) : before;
      if (newer.length >= ROOM_ROWS_MAX) (this.total -= r.rows.length), (r = { lo: newer[0]!.seq, hi, rows: [], start: false }), this.runs.set(room, r);
      r.rows.push(...newer);
      this.total += newer.length;
      changed = newer.length > 0 || hi !== r.hi;
      r.hi = hi;
      head = true;
    }
    if (r && before >= r.lo && (before <= r.hi || head)) {
      let below = r.rows.findIndex((e) => e.seq >= before);
      if (below < 0) below = r.rows.length;
      if (below < limit && !r.start) {
        // 段里不够: 只读段之下缺的那几行, 少于要的说明到群头了
        const need = limit - below;
        const older = db(room, 0, r.lo, need, "old");
        r.rows.unshift(...older);
        this.total += older.length;
        below += older.length;
        r.start = older.length < need;
        r.lo = r.start ? 0 : older[0]!.seq;
        changed = true;
      }
      const hit = r.rows.slice(Math.max(0, below - limit), below);
      if (this.touch(room, r) || changed) this.onChange(room, r);
      return this.out(hit);
    }
    const got = db(room, 0, before, limit, r ? "past" : (this.lost.get(room) ?? (this.dropped ? "drop" : "cold")));
    if (r) return this.out(got); // 比段还旧的一页 (搜索不会这样翻): 照读, 不并
    const start = got.length < limit;
    r = { lo: start ? 0 : got[0]!.seq, hi: before === Number.MAX_SAFE_INTEGER ? (got.at(-1)?.seq ?? 0) + 1 : before, rows: [...got], start };
    this.total += got.length;
    this.touch(room, r);
    this.onChange(room, r);
    return this.out(got);
  }

  /** 删掉了这一行 (覆盖写删旧插新, 挪进议题, 撤回换新号): 段里有就拿掉, 段仍完整。 */
  gone(seq: number): void {
    for (const [room, r] of this.runs) {
      if (seq < r.lo || seq >= r.hi) continue;
      const i = r.rows.findIndex((e) => e.seq === seq);
      if (i >= 0) (r.rows.splice(i, 1), this.total--, this.onChange(room, r));
    }
  }

  /** 群流里按旧号插了一行 (开张卡落定, #1631): 落在段 [lo, hi) 里就按 seq 插进去, 段仍完整 (#1794)。 */
  insert(room: string, ev: Envelope): void {
    const r = this.runs.get(room);
    if (!r || ev.seq < r.lo || ev.seq >= r.hi) return;
    insertBySeq(r.rows, ev);
    this.total++;
    if (this.total > ROWS_MAX) this.touch(room, r);
    this.onChange(room, r);
  }

  /** 原地改了这一行 (seq, 群, 议题都不变): 段里有就换成新版。 */
  patch(ev: Envelope): void {
    for (const [room, r] of this.runs) {
      if (ev.seq < r.lo || ev.seq >= r.hi) continue;
      const i = r.rows.findIndex((e) => e.seq === ev.seq);
      if (i >= 0) ((r.rows[i] = ev), this.onChange(room, r));
    }
  }

  drop(): void {
    this.runs.clear();
    (this.total = 0), this.lost.clear(), (this.dropped = true);
  }

  /** 记为最近用过, 超量淘汰别的群; 这个群的段被截短时回真。 */
  private touch(room: string, r: Run): boolean {
    const cut = r.rows.length - ROOM_ROWS_MAX;
    if (cut > 0) {
      r.rows.splice(0, cut);
      this.total -= cut;
      r.lo = r.rows[0]!.seq;
      r.start = false;
    }
    this.runs.delete(room);
    this.runs.set(room, r);
    for (const [k, v] of this.runs) {
      if (this.total <= ROWS_MAX && this.runs.size <= ROOMS_MAX) break;
      if (k === room) continue;
      this.runs.delete(k);
      this.total -= v.rows.length;
      this.lost.set(k, "evict"), this.onEvict(k);
    }
    return cut > 0;
  }

  private out(list: Envelope[]): Envelope[] {
    return list.map((e) => structuredClone(e));
  }
}

/** 议题卡的叠加内容 (#1622): 盖在 seq 这一行上; 记在议题行 card 列, 和改卡同一条 UPDATE。 */
export type CardOver = { seq: number; data: EventData };
const isTopicCard = (ev: Envelope): ev is Extract<Envelope, { kind: "event" }> => ev.kind === "event" && !!ev.dedupeKey?.startsWith(TOPIC_KEY_PREFIX) && !ev.dedupeKey.endsWith(TOPIC_END_SUFFIX);

/**
 * 议题卡读时叠加 (#1622, 主人定: 改卡不再跳到群最底下): 改卡与撤回改卡不删插群流里的卡, 卡留在原位, 内容读时从议题行盖上。
 * 只盖 seq 对得上的那一行 (结议题照旧换新 seq, 之后不再盖); 议题行每个实例只读一次 (load), 改卡时 set 当场换。
 * 断线重连补发 (since) 时按改卡那一刻的群流头号补上改过的卡; 这份只在内存, 实例回收后靠刷新 (刷新按页读, 读时照样盖上)。
 */
export class CardOverlay {
  private readonly memo = new Map<number, CardOver | null>();
  private readonly stamps = new Map<string, { head: number; grp: string }>();
  load: (topic: number) => CardOver | null = () => null;

  set(topic: number, over: CardOver, ev: { id: string; grp: string }, head: number): void {
    this.memo.set(topic, over);
    this.stamps.set(ev.id, { head, grp: ev.grp });
  }

  forget(topic: number): void {
    this.memo.delete(topic);
  }

  apply(ev: Envelope): Envelope {
    if (!isTopicCard(ev) || ev.deleted || !ev.data.topic?.id) return ev;
    const id = ev.data.topic.id;
    let o = this.memo.get(id);
    if (o === undefined) this.memo.set(id, (o = this.load(id)));
    return o && o.seq === ev.seq ? ({ ...ev, data: o.data } as Envelope) : ev;
  }

  /** 改卡那一刻群流头号不早于 since 的卡 (重连补发, 头号相等也补: 改卡不占新号); grps 为空是全部群。 */
  touched(since: number, grps?: ReadonlySet<string>): string[] {
    return [...this.stamps].filter(([, s]) => s.head >= since && (!grps || grps.has(s.grp))).map(([id]) => id);
  }
}
