import { CTX_MENTION_PREFIX, HANDOFF_FOLLOW_MS, HANDOFF_FROM_USER, HANDOFF_MSG, HANDOFF_TOPIC, SOURCE_TYPE_USER, bridgeFailKind, ctxMention, ctxTriggered, type CtxGrant, type Envelope, type HandoffDay, type HandoffEnd, type HandoffHit, type HandoffMissWhy, type HandoffObs, type HandoffTopicDay } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { botIdentity, hopOf, senderUid } from "../bots";
import type { Core } from "../core";
import { groupOf } from "../store";
import { CTX_HOP_MAX } from "./constants";
import { obsAt, obsDone, obsLastTopic, obsSave } from "./handoff-store";
import { RECEIPT_KEY, type ReceiptState } from "./receipt";
import type { Bridge } from "./store";
import { TURN_KEY } from "./supplement";

// 交接观测 (#2420): 派活, 交接, 断链各记一行, 落定与主人追问回填同一行 (群, 触发 seq, 接活方); 只记不拦, 存取见 handoff-store.ts
export type HandoffPoints = {
  "handoff.observe": { in: { obs: HandoffObs }; out: { obs: HandoffObs | null } };
  "handoff.detect": { in: { day: string; topic: HandoffTopicDay; rows: HandoffObs[] }; out: { hits: HandoffHit[] } };
  "handoff.quant.read": { in: { uid: string; days: number; now: number }; out: { since: number; now: number; days: HandoffDay[]; missing: string[]; why?: Record<string, HandoffMissWhy> } };
};

/** 切点 handoff.observe; core:handoff-log 交 handoff-store 记下; 出错只记日志, 不影响派活。 */
export async function handoffObserve(core: Core, obs: HandoffObs): Promise<void> {
  await aop.run(core, "handoff.observe", { obs }, async (x) => (await obsSave(core, x.obs), { obs: x.obs })).catch((e: unknown) => console.warn("交接观测没记上:", e));
}

// 回合开着时的静默 (只在本实例内存): 派出, 每次回帖进展, 落定时取最长一段; 实例换了就不报
const quiet = new WeakMap<SqlStorage, Map<string, { last: number; max: number }>>();
const quietOf = (sql: SqlStorage) => quiet.get(sql) ?? quiet.set(sql, new Map()).get(sql)!;
const qKey = (room: string, seq: number, to: string) => `${room}|${seq}|${to}`;

/** 回合有了新进展 (agent.mention.reply 的每一步): 记下距上次的间隔。 */
export function handoffTick(core: Core, gid: string, room: string, seq: number, now = Date.now()): void {
  const q = quietOf(core.ctx.store.sql).get(qKey(room, seq, ctxMention(gid)));
  if (q) (q.max = Math.max(q.max, now - q.last)), (q.last = now);
}

/** 引用的那条对应哪一回合: 本身就是触发消息, 或是某回合的卡 / 回执 (去重键 ctx:<令牌>|bridge:<seq> 或 |rcpt:<状态>:<seq>, 并进卡的回执记在 data.rcpt)。 */
async function quoted(core: Core, room: string, seq: number): Promise<HandoffObs[]> {
  const ev = await core.store.bySeq(seq);
  const near = ev?.ts ?? Date.now();
  const direct = await obsAt(core, room, seq, near);
  if (direct.length) return direct;
  const m = ev?.dedupeKey?.match(new RegExp(`^${CTX_MENTION_PREFIX}([^|]+)\\|(?:${TURN_KEY}|${RECEIPT_KEY}\\w+:)(\\d+)$`));
  const at = m ? Number(m[2]) : ev?.kind === "event" ? ev.data.rcpt?.seq : undefined;
  const to = m ? ctxMention(m[1]!) : undefined;
  return at ? (await obsAt(core, room, at, near)).filter((r) => !to || r.to === to) : [];
}

/** 这件事的键: 议题; 引用了一回合的接着它; 机器人接力的接着上一手交给它的那件事; 都没有就是这条消息自己。 */
async function topicOf(core: Core, ev: Envelope, room: string, from: string): Promise<string> {
  if (ev.topic) return `${HANDOFF_TOPIC}${ev.topic}`;
  const ref = ev.reply ? (await quoted(core, room, ev.reply.seq))[0] : undefined;
  if (ref) return ref.topic;
  const prev = botIdentity(ev) ? await obsLastTopic(core, room, from) : undefined;
  return prev ?? `${HANDOFF_MSG}${room}:${ev.seq}`;
}

const fromOf = (core: Core, ev: Envelope): string => botIdentity(ev)?.id ?? `${HANDOFF_FROM_USER}${senderUid(core, ev) ?? ev.source.id}`;

/** 一把令牌听到 @ 它的消息 (trigger-fire.ts heard): 送出了 (派活或触发) 记一行; 超过接力深度没触发的记一行断链, 接活方为空。 */
export async function handoffHeard(core: Core, g: CtxGrant, ev: Envelope, sent: boolean, now = Date.now()): Promise<void> {
  const cut = hopOf(ev) > CTX_HOP_MAX;
  const room = groupOf(ev);
  if (!room || ev.deleted || !ctxTriggered(ev, g.id) || (!cut && !sent)) return;
  try {
    const from = fromOf(core, ev);
    const to = cut ? "" : ctxMention(g.id);
    if (!cut) quietOf(core.ctx.store.sql).set(qKey(room, ev.seq, to), { last: now, max: 0 });
    await handoffObserve(core, { at: now, room, seq: ev.seq, topic: await topicOf(core, ev, room, from), from, to, hop: hopOf(ev) + 1, cut });
  } catch (e) {
    console.warn("交接观测没记上:", e);
  }
}

/** 回合落定 (receipt.turnSettled): 回填结局与回合内最长静默; 没有观测行的 (上线前派出的) 不补。 */
export async function handoffSettled(core: Core, b: Pick<Bridge, "gid" | "room" | "seq" | "at">, state: ReceiptState, reason: string, now = Date.now()): Promise<void> {
  const to = ctxMention(b.gid);
  const row = (await obsAt(core, b.room, b.seq, b.at)).find((r) => r.to === to);
  if (!row) return;
  const qs = quietOf(core.ctx.store.sql);
  const q = qs.get(qKey(b.room, b.seq, to));
  qs.delete(qKey(b.room, b.seq, to));
  const end: HandoffEnd = state === "done" ? "done" : bridgeFailKind(reason) === "timeout" ? "timeout" : "failed";
  await handoffObserve(core, { ...row, settledAt: now, end, ...(q ? { quietMs: Math.max(q.max, now - q.last) } : {}) });
}

/** 主人的消息 (每条落库的都过, 只有主人在议题里说话或引用时才去查): 24 小时内落定为完成的同一件事记被追问。 */
export async function handoffChase(core: Core, ev: Envelope, now = Date.now()): Promise<void> {
  const room = groupOf(ev);
  if (!room || ev.deleted || ev.source.type !== SOURCE_TYPE_USER || (!ev.topic && !ev.reply) || senderUid(core, ev) !== core.users.ownerId()) return;
  try {
    const since = now - HANDOFF_FOLLOW_MS;
    const byTopic = ev.topic ? await obsDone(core, `${HANDOFF_TOPIC}${ev.topic}`, since, now) : [];
    const byRef = ev.reply ? (await quoted(core, room, ev.reply.seq)).filter((r) => r.end === "done" && (r.settledAt ?? 0) >= since) : [];
    const seen = new Set<string>();
    for (const r of [...byTopic, ...byRef]) {
      const k = qKey(r.room, r.seq, r.to);
      if (seen.has(k) || r.chased || r.seq === ev.seq) continue;
      seen.add(k);
      await handoffObserve(core, { ...r, chased: true });
    }
  } catch (e) {
    console.warn("交接追问没记上:", e);
  }
}
