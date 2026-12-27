import type { Envelope } from "@hx-aioa/protocol";

/**
 * 群尾巴扫描 (#1794 第四片): 回合结果 (ctx turn) 与回复链 (ctx thread) 要 "某条之后 scan 行内回复它的", 原来每次按两路索引读这条之后整群 scan 行 (默认 2000) 再在内存里挑;
 * 同一条被多个令牌, 多台读副本, 退避后的 CLI 反复问, 每次整段重读。这里记住扫过的结果: 键是被回复的那条 seq, 存这一段里回复它的行与段的进度 (扫到哪一行, 数了几行, 满没满);
 * 之后新入库的行 (seq 一定最大) 由 EventStore 写入时喂进来, 段没满就数一行, 回复它的追加; 段里原地改的行换成新版。
 * 段里按旧号插一行 / 删一行 (#1957): 没满就跟着数 (插的回复它就按号插进去), 满了 (截断位置会变) 只丢这一条记录, 不再整群丢。
 * 冷实例从边缘接上的段 (#1957, store-reply-edge.ts) 记作 stale: 段之后新来的行没喂进来, 下次读时只读 top 之后缺的那截补上 (增量), 补上之前不收新行。
 * 答的与 inChannel(room, seq, scan).filter(reply.seq === seq) 逐条相同, 给拷贝; 清群, 清墓碑整份丢。
 */
export type ReplyEntry = { room: string; scan: number; n: number; top: number; full: boolean; rows: Envelope[]; stale?: boolean };
export type ReplyMore = (after: number, limit: number) => Envelope[];

// 只记回复行 (一条通常几行), 键数封顶; 超了丢最久没用的
const KEYS_MAX = 512;
const ROWS_MAX = 4000;
const inSeg = (seq: number, k: number, e: ReplyEntry) => seq > k && seq <= e.top;

// 段上的一次改动: 0 没碰到, 1 改了, -1 这条记录要丢
export type ReplyEdit = 0 | 1 | -1;

/** 按旧号插一行 (#1957): 段内没满就数一行, 回复段主的按号插进去; 满了丢这条 (截断位置变了)。段外: 没满也不 stale 的当新行收, 其余等补读。 */
export function entryInsert(k: number, e: ReplyEntry, row: Envelope): ReplyEdit {
  if (row.seq <= k || (row.seq > e.top && (e.stale || e.full))) return 0;
  if (row.seq <= e.top && e.full) return -1;
  e.n++;
  if (row.seq > e.top) e.top = row.seq;
  if (row.reply?.seq === k) {
    const i = e.rows.findIndex((x) => x.seq > row.seq);
    e.rows.splice(i < 0 ? e.rows.length : i, 0, structuredClone(row));
  }
  if (e.n >= e.scan) e.full = true;
  return 1;
}

/** 段里删了一行 (#1957): 没满就少数一行; 满了丢这条 (段要往后多读一行, 不知道是哪行)。 */
export function entryRemove(k: number, e: ReplyEntry, seq: number): ReplyEdit {
  if (!inSeg(seq, k, e)) return 0;
  if (e.full) return -1;
  e.n--;
  const i = e.rows.findIndex((x) => x.seq === seq);
  if (i >= 0) e.rows.splice(i, 1);
  return 1;
}

/** 原地改了一行 (seq, 群不变): 段里有就换成新版; 段里没有却在段内且回复段主就丢这条。 */
export function entryPatch(k: number, e: ReplyEntry, row: Envelope): ReplyEdit {
  if (!inSeg(row.seq, k, e)) return 0;
  const i = e.rows.findIndex((x) => x.seq === row.seq);
  if (i >= 0) return (e.rows[i] = structuredClone(row)), 1;
  return row.reply?.seq === k ? -1 : 0;
}

export class ReplyMemo {
  private readonly m = new Map<number, ReplyEntry>();
  private rows = 0;
  onChange: ((room: string) => void) | null = null; // 这个群的记录变了 (含被挤掉), 边缘那份跟着改 (#1957)

  /** 先答记住的 (stale 的先补读 top 之后缺的那截); 答不了 load 读库 (room 里 seq 之后最早 scan 行, 升序), 挑出回复记住。 */
  read(room: string, seq: number, scan: number, load: () => Envelope[], more?: ReplyMore): Envelope[] {
    const hit = this.m.get(seq);
    if (hit && hit.room === room && hit.scan === scan && (!hit.stale || hit.full || more)) {
      if (hit.stale) this.catchUp(seq, hit, more);
      this.m.delete(seq), this.m.set(seq, hit);
      return hit.rows.map((e) => structuredClone(e));
    }
    const all = load();
    const rows = all.filter((e) => e.reply?.seq === seq);
    this.set(seq, { room, scan, n: all.length, top: all.at(-1)?.seq ?? seq, full: all.length >= scan, rows: rows.map((e) => structuredClone(e)) });
    this.changed(room);
    return rows;
  }

  private catchUp(seq: number, e: ReplyEntry, more?: ReplyMore): void {
    const got = e.full || !more ? [] : more(e.top, e.scan - e.n);
    for (const r of got) {
      (e.n++, (e.top = r.seq));
      if (r.reply?.seq === seq) e.rows.push(structuredClone(r)), this.rows++;
    }
    if (e.n >= e.scan) e.full = true;
    e.stale = false;
    this.changed(e.room);
  }

  /** 新入库一行 (seq 比库里都大; row 是读库会读出的那一版): 同群没满 (也不是 stale) 的段数一行, 回复段主的追加。 */
  put(row: Envelope, grp: string | null): void {
    if (grp === null || !this.m.size) return;
    let hit = false;
    for (const [seq, e] of this.m) {
      if (e.room !== grp || e.full || e.stale || row.seq <= e.top) continue;
      (e.n++, (e.top = row.seq)), (hit = true);
      if (row.reply?.seq === seq) e.rows.push(structuredClone(row)), this.rows++;
      if (e.n >= e.scan) e.full = true;
    }
    if (this.rows > ROWS_MAX) this.clear();
    else if (hit) this.changed(grp);
  }

  /** 按旧号插了一行 (开张卡落定, #1957)。 */
  insert(row: Envelope, grp: string | null): void {
    this.each(grp, (k, e) => entryInsert(k, e, row));
  }

  /** 删了一行 (覆盖写删旧插新, #1957)。 */
  remove(seq: number, grp: string | null): void {
    this.each(grp, (k, e) => entryRemove(k, e, seq));
  }

  /** 原地改了一行 (seq, 群不变)。 */
  patch(row: Envelope, grp: string | null): void {
    this.each(grp, (k, e) => entryPatch(k, e, row));
  }

  has(room: string): boolean {
    for (const e of this.m.values()) if (e.room === room) return true;
    return false;
  }

  /** 这个群记着的全部段 (存边缘用)。 */
  entriesOf(room: string): [number, ReplyEntry][] {
    return [...this.m].filter(([, e]) => e.room === room);
  }

  /** 接上边缘存的段 (#1957): 都记作 stale, 已在内存的键不动。 */
  install(entries: [number, ReplyEntry][]): void {
    for (const [k, e] of entries) if (!this.m.has(k)) this.set(k, { ...e, stale: true });
  }

  dropRoom(grp: string): void {
    for (const [k, e] of this.m) if (e.room === grp) this.del(k);
  }

  clear(): void {
    this.m.clear();
    this.rows = 0;
  }

  private each(grp: string | null, fn: (k: number, e: ReplyEntry) => ReplyEdit): void {
    if (grp === null || !this.m.size) return;
    let hit = false;
    for (const [k, e] of this.m) {
      if (e.room !== grp) continue;
      const r0 = e.rows.length, d = fn(k, e);
      if (d === -1) (this.rows -= r0), this.m.delete(k);
      else this.rows += e.rows.length - r0;
      hit ||= d !== 0;
    }
    if (hit) this.changed(grp);
  }

  private changed(room: string): void {
    this.onChange?.(room);
  }

  private set(seq: number, e: ReplyEntry): void {
    this.del(seq);
    this.m.set(seq, e);
    this.rows += e.rows.length;
    for (const [k, x] of this.m) {
      if (this.m.size <= KEYS_MAX && this.rows <= ROWS_MAX) break;
      this.del(k), this.changed(x.room);
    }
  }

  private del(seq: number): void {
    const e = this.m.get(seq);
    if (e) (this.rows -= e.rows.length), this.m.delete(seq);
  }
}
