import { MENTION_AGENT_PREFIX, NUDGE_HELD_REASON, MENTION_REASON, MENTION_STATUS_FRAME, ctxScopeTopic, mentionTopicReason, type CtxGrant, ctxBridgeTurnOpen, ctxMention, ctxSourceId, ctxTriggered, parseDispatch, type MentionDelivery, type MentionDeliveryState, type MentionStatusFrame } from "@hx-aioa/protocol";
import { senderUid } from "../bots";
import { triggerFires } from "./trigger-fire";
import type { Core } from "../core";
import { eventText } from "../event-text";
import { groupOf } from "../store";
import { adapterFor, grantMode, mentionStatus } from "./grant-points";
import { botName, mentionAllowed } from "./mention";
import { BRIDGE_KEEP_MS, type CtxStore } from "./store";
import { reachHas, topicReach } from "./topic-scope";
import { nudgeHeld } from "./nudge";
import { CtxReader } from "./view";
import { relinkDue } from "./relink";
import { dispatchPaused, mentionHold } from "./dispatch-gate";

/** 切点 agent.mention.status 的 core (#661): 令牌没了, 没接入, 不收 @ (只读或只接主人对话), 不收这人的 @, 没触发 (看不到或被过滤) 是失败; 送达记录到了这条是已送达, 否则等它来取。 */
export async function ctxStatus(core: Core, store: CtxStore, x: { id: string; channel: string; seq: number }): Promise<MentionDelivery> {
  const g = store.grant(x.id);
  const name = g ? await botName(core, g, x.channel) : await endedName(core, x.id, x.channel, x.seq);
  const out = (state: MentionDeliveryState, reason?: string, retry?: MentionDelivery["retry"]): MentionDelivery => ({ id: ctxMention(x.id), name, state, ...(reason ? { reason } : {}), ...(retry ? { retry } : {}) });
  const ev = await core.store.bySeq(x.seq);
  if (!g || g.expires <= Date.now() || !core.users.get(g.uid)) return out("failed", MENTION_REASON.gone);
  if (!g.joined) return out("failed", MENTION_REASON.pending);
  if ((await grantMode(core, g)).mode === "readonly") return out("failed", (await adapterFor(core, g.product)).manual ? MENTION_REASON.owner : MENTION_REASON.readonly);
  if (!ev || !mentionAllowed(core, g, ev)) return out("failed", MENTION_REASON.denied);
  // 余下同 fires: 结构化 @ 了它, 看得到这个群, 没被过滤掉
  const rd = new CtxReader(core, g, undefined, await topicReach(core, g));
  // 议题范围只看这条在不在它读得到的议题里 (被过滤是下一行的 missed); 原因写明它现在在哪个议题 (#2075)
  if (!ev.deleted && rd.reach && !rd.reach.stream && !reachHas(rd.reach, ev) && rd.sees(groupOf(ev) ?? undefined)) return out("failed", mentionTopicReason(homeTopicOf(core, g)));
  if (ev.deleted || !ctxTriggered(ev, g.id) || !rd.sees(groupOf(ev) ?? undefined) || await rd.msg(ev) === null) return out("failed", MENTION_REASON.missed);
  // 上面都过了还不触发 (#33421): 剩下的是机器人接力超过上限 (切点 agent.trigger.fire 同一判据), 不判这里会一直显示正在转发
  if (!triggerFires(rd, ev)) return out("failed", MENTION_REASON.depth);
  // 急停或预算拦下的 (#2577): 没转给它, 不能显示 已转发
  // 拦下记录先看转发行的 hold (#2605, 落库的, 重启后还在; 同一次主键读), 没有再看内存; 都给 "重发"
  const row = store.bridgeOf(g.id, x.seq);
  const hold = row?.hold ? { paused: row.hold === "paused", reason: row.reason } : row ? undefined : mentionHold(g.id, x.seq);
  if (hold) return hold.paused ? out("paused", MENTION_REASON.paused, "resend") : out("failed", hold.reason, "resend");
  if (g.target) {
    const b = store.bridgeOf(g.id, x.seq);
    // 转发记录一周后清掉 (#1043): 更早的 @ 回合早已结束, 不再当转发中
    if (!b && ev.ts < Date.now() - BRIDGE_KEEP_MS) return out("delivered");
    if (b?.state === "forwarded" && !ctxBridgeTurnOpen(b, Date.now())) return out("failed", MENTION_REASON.timeout);
    if (b?.state === "queued") return out("forwarded", b.live ? `${b.live}, ${MENTION_REASON.queued}` : MENTION_REASON.queued);
    if (!b && ev && (await nudgeHeld(core, g, x.channel, ev))) return out("delivered", NUDGE_HELD_REASON); // 在忙时拦下的催促 (#2350)
    // 盯梢中首段已发回, 就是已回复
    const st = b?.state === "watching" ? "replied" : b?.state;
    if (!st && (await dispatchPaused(core))) return out("paused", MENTION_REASON.paused); // 重启后拦下记录没了: 急停还开着就仍是拦下
    return !st ? out("forwarded", MENTION_REASON.forwarding) : st === "failed" ? out("failed", b!.reason, relinkDue(g) ? "relink" : undefined) : out(st, st === "forwarded" && b!.done ? MENTION_REASON.still : MENTION_REASON[st]);
  }
  const cause = store.causeOf(g.id, x.channel);
  return cause && cause.seq >= x.seq ? out("delivered") : out("waiting", MENTION_REASON.waiting);
}

const homeTopicOf = (core: Core, g: CtxGrant): { id: number; title: string } | undefined => {
  const t = core.chats.topics.get(ctxScopeTopic(g.scope) ?? 0);
  return t ? { id: t.id, title: t.title } : undefined;
};

// 同一条 @ 同一个 Agent 的推送排队算, 免得后算完的旧状态盖住新的
const chains = new Map<string, Promise<void>>();

/**
 * @ 投递状态变了 (#1169, 切点 agent.mention.status): 按切点算出这一条, 只推给发消息的人 (mention_status 帧), 两端不再定时问;
 * id 同 GET 读接口 (外接令牌 id 或 agent:<keyId>); 发消息的人没有前台连接就不算; "做 #N" 派活看进度卡, 不推。
 */
export function pushMention(core: Core, id: string, channel: string, seq: number): Promise<void> {
  const key = `${id}\n${channel}\n${seq}`;
  const run = (chains.get(key) ?? Promise.resolve()).then(() => sendMention(core, id, channel, seq)).catch((e: unknown) => console.warn("推 @ 投递状态失败:", e));
  chains.set(key, run);
  void run.then(() => chains.get(key) === run && chains.delete(key));
  return run;
}

async function sendMention(core: Core, id: string, channel: string, seq: number): Promise<void> {
  const ev = await core.store.bySeq(seq);
  const tag = id.startsWith(MENTION_AGENT_PREFIX) ? id : ctxMention(id);
  if (!ev || groupOf(ev) !== channel || !(ev.mentions ?? []).includes(tag) || parseDispatch(eventText(ev))) return;
  const uid = senderUid(core, ev);
  const owner = core.users.ownerId();
  if (!uid || !core.sockets.onlineUids(owner).has(uid)) return;
  const item = await mentionStatus(core, { id, channel, seq, by: uid });
  core.sockets.toUser(uid, owner, { t: MENTION_STATUS_FRAME, channel, seq, item } satisfies MentionStatusFrame);
}

// 令牌结束后 @ 投递状态行的名字 (#671): 令牌记录已删, 从本群这个 Agent 留下的发言 (报到 "已接入", 回帖) 的来源名取; 先看最新一段, 再看这条 @ 之前一段; 取不到给空, 两端显示 "已结束的 Agent" (协议 mentionName)
const ENDED_NAME_SCAN = 300;
async function endedName(core: Core, id: string, channel: string, seq: number): Promise<string> {
  const src = ctxSourceId(id);
  for (const before of [Number.MAX_SAFE_INTEGER, seq]) {
    const evs = await core.store.groupBefore(channel, before, ENDED_NAME_SCAN);
    for (let i = evs.length - 1; i >= 0; i--) {
      const s = evs[i]!.source;
      if (s?.id === src && s.name && s.name !== id) return s.name;
    }
  }
  return "";
}
