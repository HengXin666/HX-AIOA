import { evCursor, type Envelope } from "@hx-aioa/protocol";
import { mergeCursor } from "../store-rev";

// 热窗口 (#1649): 从起点 W 起 ev 的完整后缀 (每处写都经本 Hub, 写的结果跟着改), 加起点之前原地落定过的行 (moved, 游标增量要并);
// 读得出就不去后端, VPS 不通时它补上 CF 里没有的近期行。改不准的写 (清群, 清墓碑, 落定没命中) 整个重来, 起点挪到当前头号之后
const CAP = 1000;

export class HotWindow {
  private rows: Envelope[] = []; // seq 升序, 都 >= from
  private moved = new Map<string, Envelope>(); // seq < from 的原地落定行, 按 id
  private from: number | null = null; // 起点 W: null 是还没接上
  private revFloor = 0; // 丢掉的 moved 里最大的 rev: 更早的游标答不全

  get ready(): boolean {
    return this.from !== null;
  }

  /** 从头号之后接上 (此刻之后的行都会经写入进来)。 */
  start(head: number): void {
    this.rows = [];
    this.moved.clear();
    this.from = head + 1;
    this.revFloor = 0;
  }

  /** 写的结果进窗口: 同 id 的旧版去掉, seq 在起点之后的按 seq 放进去, 之前的原地落定记进 moved。 */
  put(ev: Envelope, replaceOnly = false): void {
    if (this.from === null) return;
    const old = this.rows.findIndex((e) => e.id === ev.id);
    if (ev.seq >= this.from) {
      if (old >= 0) this.rows.splice(old, 1);
      else if (replaceOnly) return;
      const at = this.rows.findIndex((e) => e.seq > ev.seq);
      this.rows.splice(at < 0 ? this.rows.length : at, 0, ev);
      this.moved.delete(ev.id);
      this.trim();
      return;
    }
    if (old >= 0) this.rows.splice(old, 1);
    if (ev.rev !== undefined && ev.rev >= this.from) this.moved.set(ev.id, ev), this.trim();
    else if (!replaceOnly) this.moved.delete(ev.id);
  }

  /** 覆盖 put 删掉了同 id 的旧行 (可能在起点之前)。 */
  drop(id: string): void {
    this.rows = this.rows.filter((e) => e.id !== id);
    this.moved.delete(id);
  }

  private trim(): void {
    while (this.rows.length > CAP) this.from = this.rows.shift()!.seq + 1;
    for (const [id, e] of this.moved) {
      if (this.moved.size <= CAP) break;
      this.revFloor = Math.max(this.revFloor, e.rev ?? 0);
      this.moved.delete(id);
    }
  }

  /** seq 在 after 之后的最早 limit 条 (升序); cursor 时并上起点之前 rev 在游标之后的行, 合法同 EventStore (mergeCursor); 游标早于起点答不全, 返回 null。 */
  after(after: number, limit: number, match: (e: Envelope) => boolean, cursor: boolean): Envelope[] | null {
    if (this.from === null || after < this.from - 1 || (cursor && after < this.revFloor)) return null;
    const main = this.rows.filter((e) => e.seq > after && match(e)).slice(0, limit);
    const more = cursor ? [...this.moved.values()].filter((e) => e.seq <= after && evCursor(e) > after && match(e)).sort((x, y) => evCursor(x) - evCursor(y)) : [];
    return mergeCursor(main, { rows: more, full: false }, limit).map((e) => structuredClone(e));
  }

  /** seq < below 最新的 limit 条 (升序); 窗口里不够 limit 条答不全, 返回 null。 */
  before(below: number, limit: number, match: (e: Envelope) => boolean): Envelope[] | null {
    const hit = this.matches(below, match);
    return hit.length >= limit ? hit.slice(-limit).map((e) => structuredClone(e)) : null;
  }

  /** 窗口里 seq < below 的全部匹配行 (降级时与 CF 的结果合并)。 */
  matches(below: number, match: (e: Envelope) => boolean): Envelope[] {
    return this.rows.filter((e) => e.seq < below && match(e));
  }

  /** 按 seq 找: 起点之后的答得了 (找不到就是没有), 之前的返回 undefined。 */
  bySeq(seq: number): Envelope | null | undefined {
    if (this.from === null || seq < this.from) return undefined;
    const e = this.rows.find((x) => x.seq === seq);
    return e ? structuredClone(e) : null;
  }

  /** 窗口里最新的一条满足条件的 (找不到返回 undefined: 可能在起点之前)。 */
  find(match: (e: Envelope) => boolean): Envelope | undefined {
    for (let i = this.rows.length - 1; i >= 0; i--) if (match(this.rows[i]!)) return structuredClone(this.rows[i]!);
    const m = [...this.moved.values()].find(match);
    return m ? structuredClone(m) : undefined;
  }

  /** 窗口里全部行 (降级时并进 CF 的结果)。 */
  all(): readonly Envelope[] {
    return [...this.moved.values(), ...this.rows];
  }
}
