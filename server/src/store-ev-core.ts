import type { EventStore } from "./store";
import type { EvPoints } from "./store-ev";
import { pageRoom, pageTopic } from "./store-rev";

type Core = { [P in keyof EvPoints]: (raw: EventStore, x: EvPoints[P]["in"]) => EvPoints[P]["out"] | Promise<EvPoints[P]["out"]> };

/** store.ev.* 每个切点的 core: (#1649): 入参怎么落到 EventStore 的方法。Hub 的门面 EvStore 与 VPS 的 ev-store 服务共用这一张表, 两边答法一致。 */
export const EV_CORE: Core = {
  "store.ev.put": (s, x) => ({ ev: s.put(x.ev, x.now, x.fresh) }),
  "store.ev.hold": (s, x) => ({ ev: s.hold(x.ev, x.prev) }),
  "store.ev.pendOpen": (s, x) => ({ ev: s.pendOpen(x.ev) }),
  "store.ev.rewriteGoing": (s, x) => ({ ev: s.rewriteGoing(x.ev) }),
  "store.ev.settleInPlace": (s, x) => ({ ev: s.settleInPlace(x.ev) }),
  "store.ev.rewrite": (s, x) => ({ ok: s.rewrite(x.ev, x.dedupe) }),
  "store.ev.clearGroup": (s, x) => ({ n: s.clearGroup(x.key, x.before) }),
  "store.ev.pruneTombstones": (s, x) => ({ n: s.pruneTombstones(x.cutoff) }),
  "store.ev.lost": (s, x) => ({ lost: s.lost(x.id) }),
  "store.ev.get": (s, x) => ({ ev: s.get(x.id) }),
  "store.ev.inChannel": (s, x) => ({ evs: s.inChannel(x.channel, x.since, x.limit, x.groupOnly) }),
  "store.ev.repliesTo": async (s, x) => (await s.warmReplies(x.room), { evs: s.repliesTo(x.room, x.seq, x.scan) }), // 冷实例先接上边缘存的回复段 (#1957)
  "store.ev.inChannelSince": (s, x) => ({ evs: s.inChannelSince(x.channel, x.cursor, x.limit, x.groupOnly) }),
  "store.ev.lastBy": (s, x) => ({ seq: s.lastBy(x.grp, x.sourceId) }),
  "store.ev.lastBefore": (s, x) => ({ seq: s.lastBefore(x.grp, x.ts) }),
  "store.ev.topicBefore": async (s, x) => (await s.warmPage(pageTopic(x.topic)), { evs: s.topicBefore(x.topic, x.before, x.limit) }), // 冷实例先接上边缘存的最新页 (#1964)
  "store.ev.groupBefore": async (s, x) => (x.groupOnly && (await s.warmPage(pageRoom(x.key))), { evs: s.groupBefore(x.key, x.before, x.limit, x.groupOnly) }),
  "store.ev.scanBefore": async (s, x) => (await s.warmRuns(x.key), { evs: s.scanBefore(x.key, x.before, x.limit) }), // 冷实例先接上边缘存的段 (#1687)
  "store.ev.unreadBetween": (s, x) => ({ n: s.unreadBetween(x.key, x.after, x.before, x.me, x.cap, x.groupOnly) }),
  "store.ev.unreadSum": (s, x) => s.unreadSum(x.key, x.after, x.me, x.cap, x.since),
  "store.ev.floor": (s) => ({ seq: s.floor() }),
  "store.ev.withCards": (s, x) => ({ evs: s.withCards(x.evs, x.since, x.grps) }),
  "store.ev.bySeq": (s, x) => ({ ev: s.bySeq(x.seq) }),
  "store.ev.bySeqs": (s, x) => ({ evs: s.bySeqs(x.seqs) }),
  "store.ev.byCid": async (s, x) => ({ evs: await s.byCid(x.cid, x.since) }),
  "store.ev.byDedupe": (s, x) => ({ ev: s.byDedupe(x.key) }),
  "store.ev.byDedupePrefix": (s, x) => ({ evs: s.byDedupePrefix(x.prefix) }),
  "store.ev.since": (s, x) => ({ evs: s.since(x.seq, x.limit, x.kind) }),
  "store.ev.sinceIn": (s, x) => ({ evs: s.sinceIn(x.grps, x.seq, x.limit) }),
  "store.ev.recentIn": (s, x) => ({ evs: s.recentIn(x.grps, x.n) }),
  "store.ev.before": (s, x) => ({ evs: s.before(x.seq, x.limit, x.kind) }),
  "store.ev.recent": (s, x) => ({ evs: s.recent(x.n) }),
  "store.ev.head": (s) => ({ seq: s.head() }),
  "store.ev.latest": async (s, x) => ({ evs: await s.latest(x.n) }),
  "store.ev.warmTail": async (s, x) => (await s.warmTail(x.gap), {}),
};

/** 写切点: 改 ev 行或进行中卡的内存态; ev-vps 按它分写读, ev-store 服务写前抬序列下界。 */
export const EV_WRITES: ReadonlySet<keyof EvPoints> = new Set(["store.ev.put", "store.ev.hold", "store.ev.pendOpen", "store.ev.rewriteGoing", "store.ev.settleInPlace", "store.ev.rewrite", "store.ev.clearGroup", "store.ev.pruneTombstones"]);
