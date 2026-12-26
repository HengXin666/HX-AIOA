import { evCursor, type Envelope } from "@hx-aioa/protocol";
import { EventStore, groupOf } from "../store";
import type { EvPoints } from "../store-ev";

// 读切点按结果的形状分几类 (#1649), 热窗口怎么答, 两路 (VPS 与 CF 历史 / 降级期 CF) 怎么合都只看这张表
type In<P extends keyof EvPoints> = EvPoints[P]["in"];
type Match = (e: Envelope) => boolean;
/** 列表: after 是 at 之后最早的 limit 条 (cursor 按 evCursor, 并原地落定的旧行), before 是 at 之前最新的 limit 条 (升序), desc 同 before 但降序, all 是全部匹配。 */
// byCursor: 结果再按 evCursor 排 (sinceIn 逐群取完合并时这样排)
export type ListSpec = { k: "after" | "before" | "desc" | "all"; cursor?: boolean; byCursor?: boolean; at: number; limit: number; match: Match };
const ALL = Number.MAX_SAFE_INTEGER;
const any: Match = () => true;
const inGroup = (key: string, groupOnly: boolean): Match => (e) => groupOf(e) === key && (!groupOnly || e.topic == null);
const inGroups = (grps: readonly string[]): Match => {
  const set = new Set(grps);
  return (e) => set.has(groupOf(e) ?? "");
};

export const LISTS: { [P in keyof EvPoints]?: (x: In<P>) => ListSpec } = {
  "store.ev.inChannel": (x) => ({ k: "after", at: x.since, limit: x.limit, match: inGroup(x.channel, x.groupOnly) }),
  "store.ev.inChannelSince": (x) => ({ k: "after", cursor: true, at: x.cursor, limit: x.limit, match: inGroup(x.channel, x.groupOnly) }),
  "store.ev.since": (x) => ({ k: "after", cursor: true, at: x.seq, limit: x.limit, match: x.kind ? (e) => e.kind === x.kind : any }),
  "store.ev.sinceIn": (x) => ({ k: "after", cursor: true, byCursor: true, at: x.seq, limit: x.limit, match: inGroups(x.grps) }),
  "store.ev.topicBefore": (x) => ({ k: "before", at: x.before, limit: x.limit, match: (e) => e.topic === x.topic }),
  "store.ev.groupBefore": (x) => ({ k: "before", at: x.before, limit: x.limit, match: inGroup(x.key, x.groupOnly) }),
  "store.ev.scanBefore": (x) => ({ k: "before", at: x.before, limit: x.limit, match: inGroup(x.key, true) }),
  "store.ev.recent": (x) => ({ k: "before", at: ALL, limit: x.n, match: any }),
  "store.ev.latest": (x) => ({ k: "before", at: ALL, limit: x.n, match: any }),
  "store.ev.recentIn": (x) => ({ k: "before", at: ALL, limit: x.n, match: inGroups(x.grps) }),
  "store.ev.before": (x) => ({ k: "desc", at: x.seq, limit: x.limit, match: (e) => e.kind === x.kind }),
  "store.ev.bySeqs": (x) => ({ k: "all", at: Math.min(...x.seqs, ALL), limit: ALL, match: (e) => x.seqs.includes(e.seq) }),
  "store.ev.byCid": (x) => ({ k: "all", at: 0, limit: ALL, match: (e) => e.cid === x.cid && e.ts >= x.since }),
  "store.ev.byDedupePrefix": (x) => ({ k: "all", at: 0, limit: ALL, match: (e) => (EventStore.dedupeOf(e) ?? "").startsWith(x.prefix) }),
};

/** 单条: 窗口里按条件找 (bySeq 另按号答)。 */
export const ONES: { [P in keyof EvPoints]?: (x: In<P>) => Match } = {
  "store.ev.get": (x) => (e) => e.id === x.id,
  "store.ev.byDedupe": (x) => (e) => EventStore.dedupeOf(e) === x.key,
};

/** 这一行在不在列表的范围里 (降级时把窗口行并进 CF 的结果用)。 */
export function inRange(s: ListSpec): Match {
  if (s.k === "after") return (e) => (s.cursor ? evCursor(e) : e.seq) > s.at && s.match(e);
  if (s.k === "all") return s.match;
  return (e) => e.seq < s.at && s.match(e);
}

/** 两路结果合成一页: 同 id 留游标大的 (新版), 按类排序截断; 与单后端读的结果一致 (两路各自已按同一规则取过)。 */
export function mergeList(s: ListSpec, a: readonly Envelope[], b: readonly Envelope[]): Envelope[] {
  if (!b.length || !a.length) return [...(a.length ? a : b)].sort((x, y) => (s.byCursor ? evCursor(x) - evCursor(y) : 0));
  const by = new Map<string, Envelope>();
  for (const e of [...a, ...b]) {
    const had = by.get(e.id);
    if (!had || evCursor(e) > evCursor(had)) by.set(e.id, e);
  }
  const key = s.k === "after" && s.cursor ? evCursor : (e: Envelope) => e.seq;
  const all = [...by.values()].sort((x, y) => key(x) - key(y));
  if (s.k === "after") return all.slice(0, s.limit);
  if (s.k === "all") return all;
  const tail = all.slice(-s.limit);
  return s.k === "desc" ? tail.reverse() : tail;
}

/** 窗口单独答得了的列表读; 答不全返回 null。 */
export function fromWindow(s: ListSpec, w: { after: (at: number, limit: number, m: Match, cursor: boolean) => Envelope[] | null; before: (at: number, limit: number, m: Match) => Envelope[] | null; bySeq: (seq: number) => Envelope | null | undefined }, seqs?: readonly number[]): Envelope[] | null {
  if (s.k === "after") return w.after(s.at, s.limit, s.match, !!s.cursor)?.sort((x, y) => (s.byCursor ? evCursor(x) - evCursor(y) : 0)) ?? null;
  if (s.k === "before") return w.before(s.at, s.limit, s.match);
  if (s.k === "desc") return w.before(s.at, s.limit, s.match)?.reverse() ?? null;
  if (!seqs) return null;
  const got = [...new Set(seqs)].map((q) => w.bySeq(q));
  return got.some((g) => g === undefined) ? null : (got.filter(Boolean) as Envelope[]).sort((x, y) => x.seq - y.seq);
}
