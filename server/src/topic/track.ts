import { TOPIC_QUOTE_MAX, acceptanceJudgeCore, leaseCheck, ownerRenew, progressMarkCore, stateTransitionCore, topicWaitCore, type CtxIdleWait, type Topic, type TopicAcceptance, type TopicAcceptVia, type TopicChange, type TopicPatch, type TopicSource, type TopicWriter, type SourceRef } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { aop } from "../aop/run";
import { emitNotice } from "../notice/emit";
import { eventText } from "../event-text";

// 议题卡结构化字段的闸 (#2423): 改卡与回退都先过这里; 切点 topic.state.transition / topic.acceptance.judge / topic.progress.mark / topic.owner.lease / topic.wait.of, core 都在协议 topic-fields.ts
export type TrackWho = { by: string; writer: TopicWriter };
const ERR_NO_OWNER = "议题还没有负责人, 先指派负责人再续租";
const deny = (why: string) => new ApiFail(403, CODE_FORBIDDEN, why);

const sameVia = (a?: TopicAcceptVia, b?: TopicAcceptVia) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 验收结果或来源 (via, #2548) 变了的条目逐条过 topic.acceptance.judge; 放行的补上 by 与 at。
 *  没带 via 的原样留着旧的 (回读再写不丢来源); 结果改了却还带着旧 via 的, 来源不再是那个线程, 去掉。 */
function judged(core: Core, t: Topic, list: TopicAcceptance[], who: TrackWho, now: number): TopicAcceptance[] {
  const old = new Map((t.acceptance ?? []).map((a) => [a.id, a]));
  return list.map((raw) => {
    const before = old.get(raw.id);
    if (raw.passes === (before?.passes ?? "unknown") && (!raw.via || sameVia(raw.via, before?.via))) {
      const by = before && !raw.by ? { ...(before.by ? { by: before.by } : {}), ...(before.at ? { at: before.at } : {}) } : {};
      return { ...raw, ...by, ...(before?.via && !raw.via ? { via: before.via } : {}) };
    }
    const { via, ...rest } = raw;
    const item = via && before?.via && sameVia(via, before.via) ? rest : raw;
    const v = aop.runSync(core, "topic.acceptance.judge", { topic: t, item, ...(before ? { before } : {}), by: who.by, writer: who.writer }, acceptanceJudgeCore);
    if (!v.allow) throw deny(v.why ?? "验收结果不能这样改");
    return { ...item, by: item.by ?? who.by, at: item.at ?? now };
  });
}

/** 改卡前的闸: 续租换成新的 owner, 验收结果只认验收路径, state 走一步过状态闸; 返回真正要落的改动。 */
export function trackGate(core: Core, t: Topic, patch: TopicPatch | TopicChange, who: TrackWho, now: number): TopicChange {
  const { heartbeat, ...change } = patch as TopicPatch;
  if (heartbeat) {
    if (!t.owner) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_NO_OWNER);
    if (change.owner === undefined) change.owner = ownerRenew(t.owner, now);
  }
  if (change.owner) change.owner = { ...change.owner, at: change.owner.at ?? now };
  if (change.acceptance) change.acceptance = judged(core, t, change.acceptance, who, now);
  if (change.state !== undefined && change.state !== t.state) {
    const acceptance = change.acceptance ?? t.acceptance ?? [];
    const v = aop.runSync(core, "topic.state.transition", { topic: t, ...(t.state ? { from: t.state } : {}), to: change.state, by: who.by, writer: who.writer, acceptance }, stateTransitionCore);
    if (!v.allow) throw deny(v.why ?? "状态不能这样改");
  }
  return change as TopicChange;
}

/** 改完的议题过 topic.progress.mark, 算真进展才盖 lastProgressAt (不进改卡记录)。 */
export function markProgress(core: Core, before: Topic, after: Topic, by: string, now: number): Topic {
  const out = aop.runSync(core, "topic.progress.mark", { before, after, by }, (x) => ({ progress: progressMarkCore(x.before, x.after) }));
  return out.progress ? { ...after, lastProgressAt: now } : after;
}

/** 切点 topic.wait.of: 进行中议题在不在等主人 (对账, 自动换人共用); core 读 state。 */
export const topicWait = (core: Core, t: Topic | null | undefined): CtxIdleWait | null => (t ? aop.runSync(core, "topic.wait.of", { topic: t }, (x) => ({ wait: topicWaitCore(x.topic) })).wait : null);

/** 切点 topic.owner.lease (影子模式): 只给 "本该交回" 的事件, apply 恒为假, 不改负责人; 阈值等 L0 #2420 报告。 */
export const leaseShadow = (core: Core, t: Topic, now: number) => aop.runSync(core, "topic.owner.lease", { topic: t, now }, (x) => ({ ...leaseCheck(x.topic.owner, x.now), apply: false }));

const WAIT_VIA: SourceRef = { id: "system:topic-wait", name: "议题等主人", icon: "messages-square" };

/** 需要我 (#2423): 议题 state 进 wait_owner 时经 notice.emit 给主人一条 need_me, 离开 (改回在做, 待验收, 已结, 或结议题) 时撤掉同一条; 只看字段, 不猜文本。 */
export async function waitNotice(core: Core, before: Topic, after: Topic): Promise<void> {
  const was = topicWaitCore(before) === "review";
  const now = topicWaitCore(after) === "review";
  if (was === now) return;
  const base = { uid: core.users.ownerId(), via: WAIT_VIA, kind: WAIT_VIA.id, level: "need_me" as const, key: String(after.id), open: { to: "chat" as const, channel: after.room, seq: after.id } };
  await emitNotice(core, now ? { ...base, title: `议题等你: ${after.title}`, text: after.card.now ?? after.card.goal } : { ...base, text: after.title, retract: true }).catch((e: unknown) => console.warn("议题等主人的提醒没发出:", e));
}

/** 原话只给了群与消息号时 (CLI --source 群:seq), 从那条消息补节选与发送者; 消息不在那个群或已撤回的原样留着。 */
export async function fillSources(core: Core, list: TopicSource[] | undefined): Promise<TopicSource[] | undefined> {
  if (!list?.some((s) => !s.quote || !s.by)) return list;
  return Promise.all(
    list.map(async (s) => {
      if (s.quote && s.by) return s;
      const ev = await core.store.bySeq(s.seq);
      if (!ev || ev.deleted || ev.channel !== s.room) return s;
      return { ...s, quote: s.quote || eventText(ev).replace(/\s+/g, " ").slice(0, TOPIC_QUOTE_MAX), by: s.by || ev.source?.name || "" };
    }),
  );
}
