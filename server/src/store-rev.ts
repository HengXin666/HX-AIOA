import { evCursor, type Envelope, type Kind } from "@hx-aioa/protocol";

// 回合卡落定原地写与游标增量 (#1463, 拆自 store.ts): 落定时 seq 不变 (位置与引用不动), 从 ev 的自增序列取下一个号记进 rev;
// 增量读并上 rev > 游标的旧行, 游标按 evCursor = max(seq, rev)。查询带上同一句条件 SQLite 才认 ev_rev 这个部分索引
const HAS_REV = "rev IS NOT NULL";
export const REV_INDEX = `CREATE INDEX IF NOT EXISTS ev_rev ON ev (rev) WHERE ${HAS_REV}`;

type Row = { seq: number; body: string };
export type RevPage = { rows: Envelope[]; full: boolean };

/**
 * 库里这行还是 going, 没撤回, 群, 议题, 去重键, cid 都没变时, 一条 UPDATE 换正文并记 rev, 命中再把序列推到这个号;
 * seq 与列 ts 不变 (正文里的 ts 是落定时间)。行写: ev 1 + ev_rev 1 + sqlite_sequence 1。没命中返回 null。
 */
export function settleRow(sql: SqlStorage, ev: Envelope, grp: string | null, dedupe: string | null, strip: (ev: Envelope) => string): Envelope | null {
  const next = sql.exec<{ n: number }>("SELECT seq + 1 AS n FROM sqlite_sequence WHERE name = 'ev'").toArray()[0]?.n;
  if (!next) return null;
  const saved = { ...ev, rev: next } as Envelope;
  const hit = sql
    .exec<{ seq: number }>(
      "UPDATE ev SET body = ?, rev = ? WHERE id = ? AND grp IS ? AND topic IS ? AND dedupe IS ? AND cid IS ? AND gone IS NULL AND json_extract(body, '$.data.card.state') = 'going' RETURNING seq",
      strip(saved),
      next,
      ev.id,
      grp,
      ev.topic ?? null,
      dedupe,
      ev.cid ?? null,
    )
    .toArray();
  if (!hit.length) return null;
  sql.exec("UPDATE sqlite_sequence SET seq = ? WHERE name = 'ev' AND seq < ?", next, next);
  return { ...saved, seq: hit[0]!.seq } as Envelope;
}

/** rev 在游标之后且 seq 不在之后的 (seq 之后的已在主查询里), 走 ev_rev。 */
export function revRows(sql: SqlStorage, since: number, limit: number, more: string, binds: unknown[], parse: (r: Row) => Envelope): RevPage {
  const rows = sql.exec<Row>(`SELECT seq, body FROM ev INDEXED BY ev_rev WHERE ${HAS_REV} AND rev > ? AND seq <= ?${more} ORDER BY rev LIMIT ?`, since, since, ...binds, limit).toArray();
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
