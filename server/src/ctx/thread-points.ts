import { ctxHearsMention, ctxMentionAllows, ctxSourceId, ctxAgentMode, escalateRcpts, threadTransferOwner, threadWriteback, THREAD_ESCALATE_LABEL, ERR_THREAD_CLAIMED, type CtxGrant, type Envelope, type EventInput, type HandoffPacket, type SourceRef, type Thread, type ThreadEntry, type ThreadEscalateWhy, type ThreadEscalation, type ThreadMode, type ThreadWriteback, type ThreadWritebackCtx, type Topic, type TopicOwner } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import type { Core } from "../core";
import { joinOnSend } from "../projects/sync";
import { hintRoute } from "../rules/engine";
import { CTX_TEXT_MAX } from "./constants";
import { ctxSource } from "./mention";
import { ROUTE_ROOM, ROUTE_SELF } from "./send";
import { topicReach } from "./topic-scope";
import { CtxReader } from "./view";

// 协作线程的切点类型 (#2425, 契约在协议 aop-points-thread.ts) 与各自的 core:
export type ThreadPoints = {
  "thread.open.allow": { in: { from: CtxGrant; to: CtxGrant; topic: Topic; mode: ThreadMode; owner?: string }; out: { allow: boolean; why?: string } };
  "thread.deliver": { in: { thread: Thread; entry: ThreadEntry; from: CtxGrant | null; to?: CtxGrant; mention?: string; mentions?: string[]; room: string; text: string }; out: { via: "listen" | "bridge" | "none"; ev?: number } };
  "thread.ack.check": { in: { thread: Thread; by: CtxGrant; packet: HandoffPacket; restate: string }; out: { ok: boolean; why?: string } };
  "thread.escalate.route": { in: { uid: string; thread: Thread; why: ThreadEscalateWhy; parent?: Thread; owner?: string }; out: { to: string; rcpts?: string[] } };
  "thread.escalate.claim": { in: { thread: Thread; escalation: ThreadEscalation; by: CtxGrant; name: string }; out: { allow: boolean; why?: string; notice?: string; mentions: string[] } };
  "thread.result.writeback": { in: { uid: string; thread: Thread; result?: ThreadEntry; accept: ThreadEntry; topic: Topic }; out: ThreadWriteback };
  "thread.transfer.owner": { in: { uid: string; thread: Thread; topic: Topic; owner?: TopicOwner; from: string; to: string; toName: string; now: number }; out: { owner?: TopicOwner; why?: string } };
  "ctx.hop.overflow": { in: { grant: CtxGrant; ev: Envelope; hop: number; max: number; thread?: Thread }; out: { escalate: boolean; notice?: string; mentions: string[] } };
};
type P<K extends keyof ThreadPoints> = ThreadPoints[K];

// 线程系统消息的身份 (升级到主人, 接力超深的提示); 静音, 只 @ 要看的人
export const THREAD_SOURCE: SourceRef = { id: "system:thread", name: "协作线程" };
const ROUTE_QUIET = hintRoute("quiet", THREAD_SOURCE.name);
export const ERR_TO_BLIND = "接收方看不到这个议题";
export const ERR_TO_DEAF = "接收方是只读的, 收不到线程消息";
export const ERR_TO_MENTION = "接收方不接受你的 @ (它的谁能 @ 我 没放行你的颁发人)";
export const ERR_NOT_OWNER = "移交要由议题负责人发起";

/** 议题负责人 (#2423 的 owner 租约); 那一项合入前议题上没有, 给 undefined, 移交照放行。 */
export const topicOwnerOf = (t: Topic): { id: string; parent?: string } | undefined => (t as Topic & { owner?: { id: string; parent?: string } }).owner;

/** 这把令牌读得到这个议题吗: 群可见, 议题范围的令牌只读它的议题。 */
export async function seesTopic(core: Core, g: CtxGrant, t: Topic): Promise<boolean> {
  const reach = await topicReach(core, g);
  return new CtxReader(core, g, undefined, reach).sees(t.room) && (!reach || reach.topics.has(t.id));
}

/** thread.open.allow 的 core: 接收方看得到议题, 收 @, 允许发起方的颁发人 @ 它; 移交要发起方是负责人。 */
export const openAllowCore =
  (core: Core) =>
  async (x: P<"thread.open.allow">["in"]): Promise<P<"thread.open.allow">["out"]> => {
    if (!(await seesTopic(core, x.to, x.topic))) return { allow: false, why: ERR_TO_BLIND };
    if (!ctxHearsMention(x.to)) return { allow: false, why: ERR_TO_DEAF };
    if (!ctxMentionAllows(x.to, x.from.uid)) return { allow: false, why: ERR_TO_MENTION };
    if (x.mode === "transfer" && x.owner && x.owner !== ctxSourceId(x.from.id) && x.owner !== x.from.id) return { allow: false, why: ERR_NOT_OWNER };
    return { allow: true };
  };

/** 以令牌 (或线程系统身份) 在议题里发一条; hop 用线程的委托深度, 不随轮数长。 */
export async function postInTopic(core: Core, by: CtxGrant | null, room: string, topic: number, text: string, x: { mentions: string[]; hop: number; thread?: { id: string; seq: number; kind: ThreadEntry["kind"] }; line?: true }): Promise<number | undefined> {
  const input = messageInput({ text: text.slice(0, CTX_TEXT_MAX) });
  if (typeof input === "string") return undefined;
  const e = input as EventInput;
  e.channel = room;
  if (topic) e.topic = topic;
  if (x.mentions.length) e.mentions = x.mentions;
  if (e.kind === "event") e.data = { ...e.data, ...(x.thread ? { thread: x.thread } : {}), ...(x.line ? { systemLine: true as const } : {}) };
  if (!by) return (await core.pipeline.fromInput(e, { source: { ...THREAD_SOURCE }, sourceInfo: null }, ROUTE_QUIET))?.seq;
  e.hop = x.hop;
  if (!core.rooms.member(room, by.uid)) joinOnSend(core, room, by.uid);
  const ev = await core.pipeline.fromInput(e, { source: await ctxSource(core, by, room) }, core.rooms.shared(room) ? ROUTE_ROOM : ROUTE_SELF);
  return ev?.seq;
}

/** thread.deliver 的 core: 落成议题里 @ 接收方的一条消息; 之后照现成送达走: 本地 Agent 经 listen 触发包, 接了网关的云 Agent 经桥接转进它的对话。 */
export const deliverCore =
  (core: Core) =>
  async (x: P<"thread.deliver">["in"]): Promise<P<"thread.deliver">["out"]> => {
    if (!x.thread.topic) return { via: "none" };
    const mentions = x.mentions?.length ? x.mentions : x.mention ? [x.mention] : [];
    const ev = await postInTopic(core, x.from, x.room, x.thread.topic, x.text, { mentions, hop: x.thread.hop, thread: { id: x.thread.id, seq: x.entry.seq, kind: x.entry.kind } });
    const via = !x.to ? "none" : ctxAgentMode(x.to) === "bridge" ? "bridge" : "listen";
    return { via, ...(ev ? { ev } : {}) };
  };

/** thread.escalate.route 的 core: 父线程的发起方, 再议题负责人的上级, 到顶是颁发人 (主人) 本人。 */
export const escalateRouteCore = async (x: P<"thread.escalate.route">["in"]): Promise<P<"thread.escalate.route">["out"]> => ({
  to: x.parent ? ctxSourceId(x.parent.from) : x.owner || x.uid,
});

/** thread.escalate.claim 的 core (#2545): 没人接手就放行, 议题里提示其余收件人; 已有别人接手给原因。 */
export const claimCore = async (x: P<"thread.escalate.claim">["in"]): Promise<P<"thread.escalate.claim">["out"]> => {
  if (x.escalation.claim && x.escalation.claim.by !== x.by.id) return { allow: false, why: ERR_THREAD_CLAIMED(x.escalation.claim.name), mentions: [] };
  const others = escalateRcpts(x.escalation).filter((m) => m !== x.by.id && m !== ctxSourceId(x.by.id));
  return { allow: true, notice: `${x.name} 接手了升级 (${THREAD_ESCALATE_LABEL[x.escalation.why]}, 线程 ${x.thread.id})`, mentions: others };
};

/** thread.result.writeback 的 core: 协议 threadWriteback 算议题卡改动 (delivery / acceptance / 来龙去脉), 写卡在 thread.ts (#2501)。 */
export const writebackCore =
  (c: ThreadWritebackCtx) =>
  async (x: P<"thread.result.writeback">["in"]): Promise<P<"thread.result.writeback">["out"]> =>
    threadWriteback(x, c);

/** thread.transfer.owner 的 core: 协议 threadTransferOwner, 移交 ack 后负责人换成接收方 (#2501)。 */
export const transferOwnerCore = async (x: P<"thread.transfer.owner">["in"]): Promise<P<"thread.transfer.owner">["out"]> => threadTransferOwner(x);
