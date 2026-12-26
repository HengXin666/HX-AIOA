import { ctxFromEnvelope, evCursor, type Envelope } from "@hx-aioa/protocol";
import { groupOf } from "./store-row";

// 动态开张的回合卡只在内存 (#1631): 回调前因动态 (run.started 的 "上游已开始", 排队位次) 开张、还没有正文的卡不进 ev,
// 只从 ev 的自增序列预留一个号 (sqlite_sequence 1 行写) 当它的 seq 发实时帧; 接上第一段正文时照旧换新 seq 落库 (#1350 主人定),
// 一回合省掉开张那次插入 (连索引约 6 行) 和首段时删开张卡那一行。读路径 (单条, 群页, 议题页, 游标增量) 把它按 seq 并进来, 刷新看得到;
// DO 回收就丢, 同 #1350 的中间版: 卡 id 由去重键定 (stableId), 回收后再开张或首段落库还是客户端手里那张。

/** 预留: 从 ev 的自增序列取下一个号并推进序列 (1 行写); 序列还没有 ev 这一行 (空库) 返回 null, 调用方照旧落库。 */
// hi (#22729): 已发出还没被序列盖住的最大 rev, 预留的号比它大
export function reserveSeq(sql: SqlStorage, hi = 0): number | null {
  return sql.exec<{ seq: number }>("UPDATE sqlite_sequence SET seq = MAX(seq, ?) + 1 WHERE name = 'ev' RETURNING seq", hi).toArray()[0]?.seq ?? null;
}

/** 卡的 id 由去重键定 (#1631): 没落库的开张卡回收后再开张, 或首段落库时, 仍是客户端手里那张 (按 id 原地换)。两路 FNV-1a 拼 96 位。 */
export function stableId(key: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  let c = 0x9e3779b9;
  for (let i = 0; i < key.length; i++) {
    const k = key.charCodeAt(i);
    a = Math.imul(a ^ k, 0x01000193);
    b = Math.imul(b ^ k, 0x5bd1e995);
    c = Math.imul(c ^ k, 0x85ebca6b);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return `e_${hex(a)}${hex(b)}${hex(c)}`;
}

/** 没正文就落定的开张卡: 按预留的 seq 插一行并记 rev (同 settleRow, 游标增量补得到), 位置与开张时相同; 序列取不到返回 null。 */
export function settleAt(sql: SqlStorage, ev: Envelope, seq: number, dedupe: string | null, grp: string | null, strip: (ev: Envelope) => string, hi = 0): Envelope | null {
  const rev = sql.exec<{ n: number }>("SELECT MAX(seq, ?) + 1 AS n FROM sqlite_sequence WHERE name = 'ev'", hi).toArray()[0]?.n;
  if (!rev) return null;
  const out = { ...ev, seq, rev } as Envelope;
  sql.exec("INSERT INTO ev (seq, id, ts, kind, dedupe, body, grp, gone, cid, topic, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", seq, ev.id, ev.ts, ev.kind, dedupe, strip(out), grp, null, ev.cid ?? null, ev.topic ?? null, rev);
  sql.exec("UPDATE sqlite_sequence SET seq = ? WHERE name = 'ev' AND seq < ?", rev, rev);
  return out;
}

export function cardState(ev: Envelope): unknown {
  return ev.kind === "event" ? (ev.data as { card?: { state?: unknown } }).card?.state : undefined;
}

export function cardParts(ev: Envelope): number {
  const parts = ev.kind === "event" ? (ev.data as { card?: { parts?: unknown } }).card?.parts : undefined;
  return Array.isArray(parts) ? parts.length : 0;
}

// 进度卡的中间版 (#1424): 前后都是 data.progress, 状态相同且不是 done, PR 没变 (开 PR 填链接要落库)
export function progressHolds(prev: Envelope, ev: Envelope): boolean {
  const [a, b] = [prev, ev].map((e) => (e.kind === "event" ? (e.data as { progress?: { state?: unknown; pr?: unknown } }).progress : undefined));
  return !!a && !!b && a.state === b.state && b.state !== "done" && JSON.stringify(a.pr ?? null) === JSON.stringify(b.pr ?? null);
}

/** 内存里没落库的开张卡: 按 id, 另记去重键到 id。 */
export class PendingCards {
  private readonly byId = new Map<string, Envelope>();
  private readonly byKey = new Map<string, string>();

  get size(): number {
    return this.byId.size;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get(id: string): Envelope | null {
    return this.byId.get(id) ?? null;
  }

  byDedupe(key: string): Envelope | null {
    const id = this.byKey.get(key);
    return id ? (this.byId.get(id) ?? null) : null;
  }

  bySeq(seq: number): Envelope | null {
    for (const e of this.byId.values()) if (e.seq === seq) return e;
    return null;
  }

  set(ev: Envelope, key: string): Envelope {
    this.byId.set(ev.id, ev);
    this.byKey.set(key, ev.id);
    return ev;
  }

  drop(id: string): void {
    if (!this.byId.delete(id)) return;
    for (const [k, v] of this.byKey) if (v === id) this.byKey.delete(k);
  }

  /** 清群 (#1463 同): 群里 seq < before 的一起丢。 */
  dropGroup(match: (e: Envelope) => boolean): void {
    for (const e of [...this.byId.values()]) if (match(e)) this.drop(e.id);
  }

  /** 并进 before 之前最新的 limit 条 (升序): 页满时只并比页里最旧那条新的, 再截最新的 limit 条。 */
  before(list: Envelope[], match: (e: Envelope) => boolean, before: number, limit: number): Envelope[] {
    const add = this.pick(list, (e) => e.seq < before && match(e));
    if (!add.length) return list;
    const floor = list.length >= limit ? list[0]!.seq : -Infinity;
    return [...list, ...add.filter((e) => e.seq > floor)].sort((x, y) => x.seq - y.seq).slice(-limit);
  }

  /** 并进游标之后最早的 limit 条 (按 evCursor 升序): 页满时只并不晚于页里最后一条的, 再截 limit 条。 */
  since(list: Envelope[], match: (e: Envelope) => boolean, cursor: number, limit: number): Envelope[] {
    const add = this.pick(list, (e) => e.seq > cursor && match(e));
    if (!add.length) return list;
    const ceil = list.length >= limit ? evCursor(list.at(-1)!) : Infinity;
    return [...list, ...add.filter((e) => e.seq <= ceil)].sort((x, y) => evCursor(x) - evCursor(y)).slice(0, limit);
  }

  /** 内存里有没有满足 ok 的卡 (#1794 第四片: 回复段只在这个群没有没落库的卡时答)。 */
  any(ok: (e: Envelope) => boolean): boolean {
    for (const e of this.byId.values()) if (ok(e)) return true;
    return false;
  }

  private pick(list: Envelope[], ok: (e: Envelope) => boolean): Envelope[] {
    if (!this.byId.size) return [];
    const ids = new Set(list.map((e) => e.id));
    return [...this.byId.values()].filter((e) => ok(e) && !ids.has(e.id)).map((e) => structuredClone(e));
  }
}

/** ev 尾巴快照换上或补进一行 (#1696): 同 id 换新版; 没有且 seq 落在窗口里 (不超过快照头, 窗口没满或不早于第一行) 按 seq 插进去; 别的不用改 (快照头之后的冷唤醒会补读) 回 null。 */
export function snapPatch(rows: readonly Envelope[], head: number, cap: number, ev: Envelope): Envelope[] | null {
  const i = rows.findIndex((x) => x.id === ev.id);
  if (i >= 0) return rows.map((x, k) => (k === i ? ev : x));
  if (ev.seq > head || (rows.length >= cap && ev.seq < (rows[0]?.seq ?? 0))) return null;
  return [...rows, ev].sort((a, b) => a.seq - b.seq).slice(-cap);
}

// 读副本作废 (#1794 群尾巴收尾): 外接读 (群尾巴, 议题详情, 引用链, 回合结果, 合并转发, 搜索) 看到的一条消息都经 ctxFromEnvelope 归一,
// 过滤规则另按 reply / 合并转发 refs 重算摘要, 议题范围按群与议题判; 这几样之外的字段 (路由, 表情, 投票, 钉) 不进外接读
export function ctxView(ev: Envelope): string {
  const refs = ev.kind === "event" ? ((ev.data as { bundle?: { refs?: number[] } }).bundle?.refs ?? null) : null;
  return JSON.stringify([ev.deleted ? null : ctxFromEnvelope(ev), groupOf(ev), ev.topic ?? null, ev.reply?.seq ?? null, refs]);
}

/**
 * 已有的一条换了样子, 而 relay 流不会再推它 (流按游标去重): 原地改 (进行中的卡走一步只留内存, 要持久的一步原地写, 补字段, 落定) seq 不变,
 * 外接读到的 (时间, 正文, 卡片...) 不同就给这一条; 换了新 seq 的覆盖给旧的那条 (旧号从页里没了)。没有上一版, 不在群里, 外接读到的一样给 null。
 */
export function touchedOf(was: Envelope | null, now: Envelope): Envelope | null {
  if (!was || !(was.seq > 0) || !groupOf(was)) return null;
  if (now.seq !== was.seq) return was;
  return ctxView(was) === ctxView(now) ? null : now;
}
