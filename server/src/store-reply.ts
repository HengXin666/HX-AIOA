import type { Envelope } from "@hx-aioa/protocol";

/**
 * 群尾巴扫描 (#1794 第四片): 回合结果 (ctx turn) 与回复链 (ctx thread) 要 "某条之后 scan 行内回复它的", 原来每次按两路索引读这条之后整群 scan 行 (默认 2000) 再在内存里挑;
 * 同一条被多个令牌, 多台读副本, 退避后的 CLI 反复问, 每次整段重读。这里记住扫过的结果: 键是被回复的那条 seq, 存这一段里回复它的行与段的进度 (扫到哪一行, 数了几行, 满没满);
 * 之后新入库的行 (seq 一定最大) 由 EventStore 写入时喂进来, 段没满就数一行, 回复它的追加; 段里原地改的行换成新版; 段中间删行或按旧号插行 (数会变) 就丢掉这个群的记录, 下次读库。
 * 答的与 inChannel(room, seq, scan).filter(reply.seq === seq) 逐条相同, 给拷贝; 清群, 清墓碑整份丢。
 */
type Entry = { room: string; scan: number; n: number; top: number; full: boolean; rows: Envelope[] };

// 只记回复行 (一条通常几行), 键数封顶; 超了丢最久没用的
const KEYS_MAX = 512;
const ROWS_MAX = 4000;

export class ReplyMemo {
  private readonly m = new Map<number, Entry>();
  private rows = 0;

  /** 先答记住的; 答不了 load 读库 (room 里 seq 之后最早 scan 行, 升序), 挑出回复记住。 */
  read(room: string, seq: number, scan: number, load: () => Envelope[]): Envelope[] {
    const hit = this.m.get(seq);
    if (hit && hit.room === room && hit.scan === scan) {
      this.m.delete(seq), this.m.set(seq, hit);
      return hit.rows.map((e) => structuredClone(e));
    }
    const all = load();
    const rows = all.filter((e) => e.reply?.seq === seq);
    this.set(seq, { room, scan, n: all.length, top: all.at(-1)?.seq ?? seq, full: all.length >= scan, rows: rows.map((e) => structuredClone(e)) });
    return rows;
  }

  /** 新入库一行 (seq 比库里都大; row 是读库会读出的那一版): 同群没满的段数一行, 回复段主的追加。 */
  put(row: Envelope, grp: string | null): void {
    if (grp === null || !this.m.size) return;
    for (const [seq, e] of this.m) {
      if (e.room !== grp || e.full || row.seq <= e.top) continue;
      e.n++, (e.top = row.seq);
      if (row.reply?.seq === seq) e.rows.push(structuredClone(row)), this.rows++;
      if (e.n >= e.scan) e.full = true;
    }
    if (this.rows > ROWS_MAX) this.clear();
  }

  /** 原地改了一行 (seq, 群不变): 段里有就换成新版; 段里没有却在段内且回复段主 (按旧号插进来的) 就丢这个群, 段的行数变了。 */
  patch(row: Envelope, grp: string | null): void {
    if (grp === null || !this.m.size) return;
    for (const [seq, e] of this.m) {
      if (e.room !== grp || row.seq <= seq || row.seq > e.top) continue;
      const i = e.rows.findIndex((x) => x.seq === row.seq);
      if (i >= 0) e.rows[i] = structuredClone(row);
      else if (row.reply?.seq === seq) return this.dropRoom(grp);
    }
  }

  /** 段里删了一行或按旧号插了一行: 这个群的记录全丢 (段的行数与截断位置会变)。 */
  touch(seq: number, grp: string | null): void {
    if (grp === null) return;
    for (const [k, e] of this.m) if (e.room === grp && seq > k && seq <= e.top) return this.dropRoom(grp);
  }

  dropRoom(grp: string): void {
    for (const [k, e] of this.m) if (e.room === grp) this.del(k);
  }

  clear(): void {
    this.m.clear();
    this.rows = 0;
  }

  private set(seq: number, e: Entry): void {
    this.del(seq);
    this.m.set(seq, e);
    this.rows += e.rows.length;
    for (const k of this.m.keys()) {
      if (this.m.size <= KEYS_MAX && this.rows <= ROWS_MAX) break;
      this.del(k);
    }
  }

  private del(seq: number): void {
    const e = this.m.get(seq);
    if (e) (this.rows -= e.rows.length), this.m.delete(seq);
  }
}
