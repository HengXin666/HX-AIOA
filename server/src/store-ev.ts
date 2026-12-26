import type { Envelope, Kind } from "@hx-aioa/protocol";
import { aop } from "./aop/run";
import type { Core } from "./core";
import type { EventStore } from "./store";
import type { CardOverlay } from "./store-rev";
import type { TopicStore } from "./topic/store";

// 群消息存储的具名切点 store.ev.* (#1640, 契约在协议 aop-points-store.ts): 业务代码只经 EvStore 调, core: 是 DO SQLite 的 EventStore;
// 换后端 (VPS) 是在这些切点上挂 replace 切面, 不在调用方写分支。帧格式, ev_rev 与补拉断档 (floor / head / lost) 由同一后端成组回答
type Evs = { evs: Envelope[] };
type One = { ev: Envelope | null };
type Num = { n: number };
type At = { seq: number | null };
export type EvPoints = {
  "store.ev.put": { in: { ev: Envelope; now: number; fresh: boolean }; out: { ev: Envelope } };
  "store.ev.hold": { in: { ev: Envelope; prev: Envelope | null }; out: One };
  "store.ev.pendOpen": { in: { ev: Envelope }; out: One };
  "store.ev.rewriteGoing": { in: { ev: Envelope }; out: One };
  "store.ev.settleInPlace": { in: { ev: Envelope }; out: One };
  "store.ev.rewrite": { in: { ev: Envelope; dedupe: boolean }; out: { ok: boolean } };
  "store.ev.clearGroup": { in: { key: string; before: number }; out: Num };
  "store.ev.pruneTombstones": { in: { cutoff: number }; out: Num };
  "store.ev.lost": { in: { id: string }; out: { lost: boolean } };
  "store.ev.get": { in: { id: string }; out: One };
  "store.ev.inChannel": { in: { channel: string; since: number; limit: number; groupOnly: boolean }; out: Evs };
  "store.ev.inChannelSince": { in: { channel: string; cursor: number; limit: number; groupOnly: boolean }; out: Evs };
  "store.ev.lastBy": { in: { grp: string; sourceId: string }; out: At };
  "store.ev.lastBefore": { in: { grp: string; ts: number }; out: At };
  "store.ev.topicBefore": { in: { topic: number; before: number; limit: number }; out: Evs };
  "store.ev.groupBefore": { in: { key: string; before: number; limit: number; groupOnly: boolean }; out: Evs };
  "store.ev.scanBefore": { in: { key: string; before: number; limit: number }; out: Evs };
  "store.ev.unreadBetween": { in: { key: string; after: number; before: number; me: string; cap: number; groupOnly: boolean }; out: Num };
  "store.ev.floor": { in: Record<string, never>; out: { seq: number } };
  "store.ev.withCards": { in: { evs: Envelope[]; since: number; grps?: readonly string[] | undefined }; out: Evs };
  "store.ev.bySeq": { in: { seq: number }; out: One };
  "store.ev.bySeqs": { in: { seqs: number[] }; out: Evs };
  "store.ev.byCid": { in: { cid: string; since: number }; out: Evs };
  "store.ev.byDedupe": { in: { key: string }; out: One };
  "store.ev.byDedupePrefix": { in: { prefix: string }; out: Evs };
  "store.ev.since": { in: { seq: number; limit: number; kind?: Kind | undefined }; out: Evs };
  "store.ev.sinceIn": { in: { grps: string[]; seq: number; limit: number }; out: Evs };
  "store.ev.recentIn": { in: { grps: string[]; n: number }; out: Evs };
  "store.ev.before": { in: { seq: number; limit: number; kind: Kind }; out: Evs };
  "store.ev.recent": { in: { n: number }; out: Evs };
  "store.ev.head": { in: Record<string, never>; out: { seq: number } };
  "store.ev.latest": { in: { n: number }; out: Evs };
  "store.ev.warmTail": { in: { gap?: number | undefined }; out: Record<string, never> };
};
const NONE: Record<string, never> = {};

/** 群消息存储门面: 方法与参数同 EventStore 但都异步 (切点可挂网络后端), 每个都经 store.ev.* 切点; Hub 还没挂上 core (构造期) 与单测里没有 core 时直接跑 core:。 */
export class EvStore {
  constructor(
    private readonly raw: EventStore,
    private readonly core: () => Core | undefined,
  ) {}

  private async<P extends keyof EvPoints>(point: P, input: EvPoints[P]["in"], inner: (x: EvPoints[P]["in"]) => Promise<EvPoints[P]["out"]>): Promise<EvPoints[P]["out"]> {
    const c = this.core();
    return c ? aop.run(c, point, input as never, inner as never) : inner(input);
  }

  // 内存里的读时叠加与计数, 不是存储读写, 不过切点
  get cards(): CardOverlay {
    return this.raw.cards;
  }
  get durable(): number {
    return this.raw.durable;
  }
  set topicStat(t: TopicStore | null) {
    this.raw.topicStat = t;
  }
  edgeIdle(): Promise<void> {
    return this.raw.edgeIdle();
  }

  async put(ev: Envelope, now = Date.now(), fresh = false): Promise<Envelope> {
    return (await this.async("store.ev.put", { ev, now, fresh }, async (x) => ({ ev: this.raw.put(x.ev, x.now, x.fresh) }))).ev;
  }
  async hold(ev: Envelope, prev: Envelope | null): Promise<Envelope | null> {
    return (await this.async("store.ev.hold", { ev, prev }, async (x) => ({ ev: this.raw.hold(x.ev, x.prev) }))).ev;
  }
  async pendOpen(ev: Envelope): Promise<Envelope | null> {
    return (await this.async("store.ev.pendOpen", { ev }, async (x) => ({ ev: this.raw.pendOpen(x.ev) }))).ev;
  }
  async rewriteGoing(ev: Envelope): Promise<Envelope | null> {
    return (await this.async("store.ev.rewriteGoing", { ev }, async (x) => ({ ev: this.raw.rewriteGoing(x.ev) }))).ev;
  }
  async settleInPlace(ev: Envelope): Promise<Envelope | null> {
    return (await this.async("store.ev.settleInPlace", { ev }, async (x) => ({ ev: this.raw.settleInPlace(x.ev) }))).ev;
  }
  async rewrite(ev: Envelope, dedupe = false): Promise<boolean> {
    return (await this.async("store.ev.rewrite", { ev, dedupe }, async (x) => ({ ok: this.raw.rewrite(x.ev, x.dedupe) }))).ok;
  }
  async clearGroup(key: string, before: number): Promise<number> {
    return (await this.async("store.ev.clearGroup", { key, before }, async (x) => ({ n: this.raw.clearGroup(x.key, x.before) }))).n;
  }
  async pruneTombstones(cutoff: number): Promise<number> {
    return (await this.async("store.ev.pruneTombstones", { cutoff }, async (x) => ({ n: this.raw.pruneTombstones(x.cutoff) }))).n;
  }
  async lost(id: string): Promise<boolean> {
    return (await this.async("store.ev.lost", { id }, async (x) => ({ lost: this.raw.lost(x.id) }))).lost;
  }
  async get(id: string): Promise<Envelope | null> {
    return (await this.async("store.ev.get", { id }, async (x) => ({ ev: this.raw.get(x.id) }))).ev;
  }
  async inChannel(channel: string, since: number, limit: number, groupOnly = false): Promise<Envelope[]> {
    return (await this.async("store.ev.inChannel", { channel, since, limit, groupOnly }, async (x) => ({ evs: this.raw.inChannel(x.channel, x.since, x.limit, x.groupOnly) }))).evs;
  }
  async inChannelSince(channel: string, cursor: number, limit: number, groupOnly = false): Promise<Envelope[]> {
    return (await this.async("store.ev.inChannelSince", { channel, cursor, limit, groupOnly }, async (x) => ({ evs: this.raw.inChannelSince(x.channel, x.cursor, x.limit, x.groupOnly) }))).evs;
  }
  async lastBy(grp: string, sourceId: string): Promise<number | null> {
    return (await this.async("store.ev.lastBy", { grp, sourceId }, async (x) => ({ seq: this.raw.lastBy(x.grp, x.sourceId) }))).seq;
  }
  async lastBefore(grp: string, ts: number): Promise<number | null> {
    return (await this.async("store.ev.lastBefore", { grp, ts }, async (x) => ({ seq: this.raw.lastBefore(x.grp, x.ts) }))).seq;
  }
  async topicBefore(topic: number, before: number, limit: number): Promise<Envelope[]> {
    return (await this.async("store.ev.topicBefore", { topic, before, limit }, async (x) => ({ evs: this.raw.topicBefore(x.topic, x.before, x.limit) }))).evs;
  }
  async groupBefore(key: string, before: number, limit: number, groupOnly = false): Promise<Envelope[]> {
    return (await this.async("store.ev.groupBefore", { key, before, limit, groupOnly }, async (x) => ({ evs: this.raw.groupBefore(x.key, x.before, x.limit, x.groupOnly) }))).evs;
  }
  async scanBefore(key: string, before: number, limit: number): Promise<Envelope[]> {
    return (await this.async("store.ev.scanBefore", { key, before, limit }, async (x) => ({ evs: this.raw.scanBefore(x.key, x.before, x.limit) }))).evs;
  }
  async unreadBetween(key: string, after: number, before: number, me: string, cap: number, groupOnly = false): Promise<number> {
    return (await this.async("store.ev.unreadBetween", { key, after, before, me, cap, groupOnly }, async (x) => ({ n: this.raw.unreadBetween(x.key, x.after, x.before, x.me, x.cap, x.groupOnly) }))).n;
  }
  async floor(): Promise<number> {
    return (await this.async("store.ev.floor", NONE, async () => ({ seq: this.raw.floor() }))).seq;
  }
  async withCards(evs: Envelope[], since: number, grps?: readonly string[]): Promise<Envelope[]> {
    return (await this.async("store.ev.withCards", { evs, since, grps }, async (x) => ({ evs: this.raw.withCards(x.evs, x.since, x.grps) }))).evs;
  }
  async bySeq(seq: number): Promise<Envelope | null> {
    return (await this.async("store.ev.bySeq", { seq }, async (x) => ({ ev: this.raw.bySeq(x.seq) }))).ev;
  }
  async bySeqs(seqs: number[]): Promise<Envelope[]> {
    return (await this.async("store.ev.bySeqs", { seqs }, async (x) => ({ evs: this.raw.bySeqs(x.seqs) }))).evs;
  }
  async byCid(cid: string, since: number): Promise<Envelope[]> {
    return (await this.async("store.ev.byCid", { cid, since }, async (x) => ({ evs: this.raw.byCid(x.cid, x.since) }))).evs;
  }
  async byDedupe(key: string): Promise<Envelope | null> {
    return (await this.async("store.ev.byDedupe", { key }, async (x) => ({ ev: this.raw.byDedupe(x.key) }))).ev;
  }
  async byDedupePrefix(prefix: string): Promise<Envelope[]> {
    return (await this.async("store.ev.byDedupePrefix", { prefix }, async (x) => ({ evs: this.raw.byDedupePrefix(x.prefix) }))).evs;
  }
  async since(seq: number, limit: number, kind?: Kind): Promise<Envelope[]> {
    return (await this.async("store.ev.since", { seq, limit, kind }, async (x) => ({ evs: this.raw.since(x.seq, x.limit, x.kind) }))).evs;
  }
  async sinceIn(grps: string[], seq: number, limit: number): Promise<Envelope[]> {
    return (await this.async("store.ev.sinceIn", { grps, seq, limit }, async (x) => ({ evs: this.raw.sinceIn(x.grps, x.seq, x.limit) }))).evs;
  }
  async recentIn(grps: string[], n: number): Promise<Envelope[]> {
    return (await this.async("store.ev.recentIn", { grps, n }, async (x) => ({ evs: this.raw.recentIn(x.grps, x.n) }))).evs;
  }
  async before(seq: number, limit: number, kind: Kind): Promise<Envelope[]> {
    return (await this.async("store.ev.before", { seq, limit, kind }, async (x) => ({ evs: this.raw.before(x.seq, x.limit, x.kind) }))).evs;
  }
  async recent(n: number): Promise<Envelope[]> {
    return (await this.async("store.ev.recent", { n }, async (x) => ({ evs: this.raw.recent(x.n) }))).evs;
  }
  async head(): Promise<number> {
    return (await this.async("store.ev.head", NONE, async () => ({ seq: this.raw.head() }))).seq;
  }
  async latest(n: number): Promise<Envelope[]> {
    return (await this.async("store.ev.latest", { n }, async (x) => ({ evs: await this.raw.latest(x.n) }))).evs;
  }
  async warmTail(gap?: number): Promise<void> {
    await this.async("store.ev.warmTail", { gap }, async (x) => (await this.raw.warmTail(x.gap), NONE));
  }
}
