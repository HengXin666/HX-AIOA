import type { Envelope, Kind } from "@hx-aioa/protocol";
import { aop } from "./aop/run";
import type { Core } from "./core";
import type { EventStore } from "./store";
import { EV_CORE } from "./store-ev-core";
import { replayStat, type StatOp } from "./store-stat";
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
  "store.ev.repliesTo": { in: { room: string; seq: number; scan: number }; out: Evs };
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
// 触发时刻 (#1741): 读防护每次外接读都按令牌的触发 seq 取 ts, 原来逐条 bySeq 读库; 普通消息 (不是卡, 没去重键, 没撤回) 的 ts 跟着 seq 不变, 记住;
// 经门面的写按消息 id 作废那一条, 清群与清墓碑全丢; gen 防读库期间有写把旧值记进来
const STAMPS_MAX = 4096;
class Stamps {
  private readonly at = new Map<number, { id: string; ts: number }>();
  private readonly seqOf = new Map<string, number>();
  gen = 0;
  get = (seq: number): number | undefined => this.at.get(seq)?.ts;
  note(ev: Envelope, gen: number): void {
    if (gen !== this.gen || ev.deleted || ev.dedupeKey || ev.kind !== "event" || (ev.data as { card?: unknown }).card !== undefined) return;
    if (this.at.size >= STAMPS_MAX) this.clear();
    this.at.set(ev.seq, { id: ev.id, ts: ev.ts });
    this.seqOf.set(ev.id, ev.seq);
  }
  forget(id: string): void {
    this.gen++;
    const seq = this.seqOf.get(id);
    if (seq !== undefined) (this.at.delete(seq), this.seqOf.delete(id));
  }
  clear(): void {
    this.gen++;
    this.at.clear();
    this.seqOf.clear();
  }
}

/** 群消息存储门面: 方法与参数同 EventStore 但都异步 (切点可挂网络后端), 每个都经 store.ev.* 切点, core: 查 EV_CORE 表; Hub 还没挂上 core (构造期) 与单测里没有 core 时直接跑 core:。 */
export class EvStore {
  private readonly stamps = new Stamps();

  constructor(
    private readonly raw: EventStore,
    private readonly core: () => Core | undefined,
    readonly hub = "", // 所在实例 (#1649): 主 Hub 为空, 子号 Hub 是 DO id; 换后端按它分库
  ) {}

  private run<P extends keyof EvPoints>(point: P, input: EvPoints[P]["in"]): Promise<EvPoints[P]["out"]> {
    const inner = (x: EvPoints[P]["in"]) => this.local(point, x);
    const c = this.core();
    return c ? aop.run(c, point, input as never, inner as never) : inner(input);
  }

  /** 直接跑某个切点的 core: (DO SQLite), 不过切面: 换后端的切面降级, 回灌与读历史用。 */
  async local<P extends keyof EvPoints>(point: P, input: EvPoints[P]["in"]): Promise<EvPoints[P]["out"]> {
    return (EV_CORE[point] as (s: EventStore, x: EvPoints[P]["in"]) => EvPoints[P]["out"] | Promise<EvPoints[P]["out"]>)(this.raw, input);
  }

  /** 别的后端写时记下的议题汇总副作用, 在本实例的议题表上照做 (#1649)。 */
  replay(ops: readonly StatOp[]): void {
    replayStat(this.raw.topicStat, ops);
  }

  /** 把本地 ev 自增序列抬到 min 之后 (#1649): 降级写 CF 时新号接在别的后端已发的号后面。 */
  raise(min: number): void {
    this.raw.raise(min);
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
  /** 段里的原地落定推迟到段末 (#1861): 只是本地写的合并时机, 不是存储读写; 换后端时本地不写, 段等于直接跑。 */
  settleBatch<T>(fn: () => Promise<T>): Promise<T> {
    return this.raw.settleBatch(fn);
  }

  async put(ev: Envelope, now = Date.now(), fresh = false): Promise<Envelope> {
    this.stamps.forget(ev.id);
    return (await this.run("store.ev.put", { ev, now, fresh })).ev;
  }
  async hold(ev: Envelope, prev: Envelope | null): Promise<Envelope | null> {
    this.stamps.forget(ev.id);
    return (await this.run("store.ev.hold", { ev, prev })).ev;
  }
  async pendOpen(ev: Envelope): Promise<Envelope | null> {
    this.stamps.forget(ev.id);
    return (await this.run("store.ev.pendOpen", { ev })).ev;
  }
  async rewriteGoing(ev: Envelope): Promise<Envelope | null> {
    this.stamps.forget(ev.id);
    return (await this.run("store.ev.rewriteGoing", { ev })).ev;
  }
  async settleInPlace(ev: Envelope): Promise<Envelope | null> {
    this.stamps.forget(ev.id);
    return (await this.run("store.ev.settleInPlace", { ev })).ev;
  }
  async rewrite(ev: Envelope, dedupe = false): Promise<boolean> {
    this.stamps.forget(ev.id);
    return (await this.run("store.ev.rewrite", { ev, dedupe })).ok;
  }
  async clearGroup(key: string, before: number): Promise<number> {
    this.stamps.clear();
    return (await this.run("store.ev.clearGroup", { key, before })).n;
  }
  async pruneTombstones(cutoff: number): Promise<number> {
    this.stamps.clear();
    return (await this.run("store.ev.pruneTombstones", { cutoff })).n;
  }
  async lost(id: string): Promise<boolean> {
    return (await this.run("store.ev.lost", { id })).lost;
  }
  async get(id: string): Promise<Envelope | null> {
    return (await this.run("store.ev.get", { id })).ev;
  }
  async inChannel(channel: string, since: number, limit: number, groupOnly = false): Promise<Envelope[]> {
    return (await this.run("store.ev.inChannel", { channel, since, limit, groupOnly })).evs;
  }
  /** inChannel(room, seq, scan) 里回复 seq 的行 (#1794 第四片): 同一条只第一次读库。 */
  async repliesTo(room: string, seq: number, scan: number): Promise<Envelope[]> {
    return (await this.run("store.ev.repliesTo", { room, seq, scan })).evs;
  }
  async inChannelSince(channel: string, cursor: number, limit: number, groupOnly = false): Promise<Envelope[]> {
    return (await this.run("store.ev.inChannelSince", { channel, cursor, limit, groupOnly })).evs;
  }
  async lastBy(grp: string, sourceId: string): Promise<number | null> {
    return (await this.run("store.ev.lastBy", { grp, sourceId })).seq;
  }
  async lastBefore(grp: string, ts: number): Promise<number | null> {
    return (await this.run("store.ev.lastBefore", { grp, ts })).seq;
  }
  async topicBefore(topic: number, before: number, limit: number): Promise<Envelope[]> {
    return (await this.run("store.ev.topicBefore", { topic, before, limit })).evs;
  }
  async groupBefore(key: string, before: number, limit: number, groupOnly = false): Promise<Envelope[]> {
    return (await this.run("store.ev.groupBefore", { key, before, limit, groupOnly })).evs;
  }
  async scanBefore(key: string, before: number, limit: number): Promise<Envelope[]> {
    return (await this.run("store.ev.scanBefore", { key, before, limit })).evs;
  }
  async unreadBetween(key: string, after: number, before: number, me: string, cap: number, groupOnly = false): Promise<number> {
    return (await this.run("store.ev.unreadBetween", { key, after, before, me, cap, groupOnly })).n;
  }
  async floor(): Promise<number> {
    return (await this.run("store.ev.floor", NONE)).seq;
  }
  async withCards(evs: Envelope[], since: number, grps?: readonly string[]): Promise<Envelope[]> {
    return (await this.run("store.ev.withCards", { evs, since, grps })).evs;
  }
  async bySeq(seq: number): Promise<Envelope | null> {
    return (await this.run("store.ev.bySeq", { seq })).ev;
  }
  /** 这条消息的时刻, 没有给 0 (同 bySeq(seq)?.ts ?? 0); 普通消息读过就记住 (#1741)。 */
  async tsAt(seq: number): Promise<number> {
    const hit = this.stamps.get(seq);
    if (hit !== undefined) return hit;
    const gen = this.stamps.gen;
    const ev = await this.bySeq(seq);
    if (ev) this.stamps.note(ev, gen);
    return ev?.ts ?? 0;
  }
  async bySeqs(seqs: number[]): Promise<Envelope[]> {
    return (await this.run("store.ev.bySeqs", { seqs })).evs;
  }
  async byCid(cid: string, since: number): Promise<Envelope[]> {
    return (await this.run("store.ev.byCid", { cid, since })).evs;
  }
  async byDedupe(key: string): Promise<Envelope | null> {
    return (await this.run("store.ev.byDedupe", { key })).ev;
  }
  async byDedupePrefix(prefix: string): Promise<Envelope[]> {
    return (await this.run("store.ev.byDedupePrefix", { prefix })).evs;
  }
  async since(seq: number, limit: number, kind?: Kind): Promise<Envelope[]> {
    return (await this.run("store.ev.since", { seq, limit, kind })).evs;
  }
  async sinceIn(grps: string[], seq: number, limit: number): Promise<Envelope[]> {
    return (await this.run("store.ev.sinceIn", { grps, seq, limit })).evs;
  }
  async recentIn(grps: string[], n: number): Promise<Envelope[]> {
    return (await this.run("store.ev.recentIn", { grps, n })).evs;
  }
  async before(seq: number, limit: number, kind: Kind): Promise<Envelope[]> {
    return (await this.run("store.ev.before", { seq, limit, kind })).evs;
  }
  async recent(n: number): Promise<Envelope[]> {
    return (await this.run("store.ev.recent", { n })).evs;
  }
  async head(): Promise<number> {
    return (await this.run("store.ev.head", NONE)).seq;
  }
  async latest(n: number): Promise<Envelope[]> {
    return (await this.run("store.ev.latest", { n })).evs;
  }
  async warmTail(gap?: number): Promise<void> {
    await this.run("store.ev.warmTail", { gap });
  }
}
