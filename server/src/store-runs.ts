import type { Envelope } from "@hx-aioa/protocol";

// 搜索扫过的群流段 (#1606): 一个群 [lo, hi) 之间的群流行 (不含议题行) 全在 rows (升序); start 为真时 lo 之下再没有行。
// 新消息的 seq 都比库里最大的大, 落在 hi 之外, 不影响已记的段; 改过的行 (删旧插新, 原地改) 由 EventStore 写入时同步, 清群与清墓碑整份作废。
type Run = { lo: number; hi: number; rows: Envelope[]; start: boolean };
/** 读库: 群 room 群流里 from <= seq < before 最新的 limit 行, 升序。 */
export type RangeRead = (room: string, from: number, before: number, limit: number) => Envelope[];

const ROOM_ROWS_MAX = 2400; // 一次搜索每群最多扫 2000 行 (CTX_SEARCH_SCAN), 留一页余量
const ROWS_MAX = 8000; // 全部群合计, 超了按最久没用的群丢
const ROOMS_MAX = 32;

export class ScanRuns {
  private readonly runs = new Map<string, Run>();
  private total = 0;

  /** 同 groupBefore(room, before, limit, true): 段里够数直接答, 不够只读段外缺的那一截 (比段新的, 比段旧的), 读到的并进段。给拷贝。 */
  read(room: string, before: number, limit: number, db: RangeRead): Envelope[] {
    if (limit <= 0) return [];
    let r = this.runs.get(room);
    if (r && before > r.hi) {
      // 段之后到 before 之间的行 (一般只有几条新消息); 少于 limit 条说明这一截读全了, 接到段上
      const newer = db(room, r.hi, before, limit);
      if (newer.length >= limit) return this.out(newer);
      r.rows.push(...newer);
      this.total += newer.length;
      r.hi = before === Number.MAX_SAFE_INTEGER ? Math.max(r.hi, (newer.at(-1)?.seq ?? r.hi - 1) + 1) : before;
    }
    if (r && before >= r.lo && before <= r.hi) {
      let below = r.rows.findIndex((e) => e.seq >= before);
      if (below < 0) below = r.rows.length;
      if (below < limit && !r.start) {
        // 段里不够: 只读段之下缺的那几行, 少于要的说明到群头了
        const need = limit - below;
        const older = db(room, 0, r.lo, need);
        r.rows.unshift(...older);
        this.total += older.length;
        below += older.length;
        r.start = older.length < need;
        r.lo = r.start ? 0 : older[0]!.seq;
      }
      const hit = r.rows.slice(Math.max(0, below - limit), below);
      this.touch(room, r);
      return this.out(hit);
    }
    const got = db(room, 0, before, limit);
    if (r) return this.out(got); // 比段还旧的一页 (搜索不会这样翻): 照读, 不并
    const start = got.length < limit;
    r = { lo: start ? 0 : got[0]!.seq, hi: before === Number.MAX_SAFE_INTEGER ? (got.at(-1)?.seq ?? 0) + 1 : before, rows: [...got], start };
    this.total += got.length;
    this.touch(room, r);
    return this.out(got);
  }

  /** 删掉了这一行 (覆盖写删旧插新, 挪进议题, 撤回换新号): 段里有就拿掉, 段仍完整。 */
  gone(seq: number): void {
    for (const r of this.runs.values()) {
      if (seq < r.lo || seq >= r.hi) continue;
      const i = r.rows.findIndex((e) => e.seq === seq);
      if (i >= 0) (r.rows.splice(i, 1), this.total--);
    }
  }

  /** 原地改了这一行 (seq, 群, 议题都不变): 段里有就换成新版。 */
  patch(ev: Envelope): void {
    for (const r of this.runs.values()) {
      if (ev.seq < r.lo || ev.seq >= r.hi) continue;
      const i = r.rows.findIndex((e) => e.seq === ev.seq);
      if (i >= 0) r.rows[i] = ev;
    }
  }

  drop(): void {
    this.runs.clear();
    this.total = 0;
  }

  private touch(room: string, r: Run): void {
    if (r.rows.length > ROOM_ROWS_MAX) {
      const cut = r.rows.length - ROOM_ROWS_MAX;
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
    }
  }

  private out(list: Envelope[]): Envelope[] {
    return list.map((e) => structuredClone(e));
  }
}
