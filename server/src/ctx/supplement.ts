import { CTX_MENTION_PREFIX, ctxBridgeTurnOpen, ctxHearsMention, ctxMention, ctxSourceId, parseMsgCard, type CtxGrant, type Envelope, type MsgCard, type TurnHead, type TurnStep } from "@hx-aioa/protocol";
import { hopOf, senderUid } from "../bots";
import type { Core } from "../core";
import { legacyText } from "../legacy";
import { groupOf } from "../store";
import { mergeTurn, supplementMention } from "./grant-points";
import { mentionAllowed } from "./mention";
import { postTurn } from "./send";
import { CtxReader } from "./view";

// 补充 (#778): 人引用了一条 @ 外接 Agent 的消息 (或它自己的回复), 没再 @ 它, 也转给它; 算不算过切点 agent.mention.supplement,
// 转过去走 agent.mention.forward, 正文开头标明是补充并带上引用的那条
export const SUPPLEMENT_MARK = "补充";
const QUOTE_MAX = 80;

/** 落库后: 被引用那条里 @ 的与发它的外接令牌 (去掉这条已 @ 的 skip), 逐个问切点, 算补充且照 @ 的门槛听得到的交给 route。 */
export async function routeSupplements(core: Core, ev: Envelope, skip: Set<string>, route: (rd: CtxReader) => Promise<void>): Promise<void> {
  if (!ev.reply || ev.deleted) return;
  const ref = core.store.bySeq(ev.reply.seq);
  const room = groupOf(ev);
  if (!ref || !room || groupOf(ref) !== room) return;
  const ids = [...new Set([...(ref.mentions ?? []), ref.source?.id ?? ""].filter((m) => m.startsWith(CTX_MENTION_PREFIX)).map((m) => m.slice(CTX_MENTION_PREFIX.length)))];
  const sender = ev.source?.id ?? "";
  for (const id of ids) {
    const g = core.ctx.store.grant(id);
    if (skip.has(id) || !g || g.expires <= Date.now() || !core.users.get(g.uid) || sender === ctxMention(id)) continue;
    const ask = { grant: g, channel: room, seq: ev.seq, by: senderUid(core, ev) ?? "", hop: hopOf(ev), ref: { seq: ref.seq, mentioned: !!ref.mentions?.includes(ctxMention(id)), own: ref.source?.id === ctxMention(id) } };
    try {
      if (!(await supplementMention(core, ask)).supplement) continue;
      const rd = new CtxReader(core, g);
      if (ctxHearsMention(g) && mentionAllowed(core, g, ev) && rd.sees(room) && rd.msg(ev) !== null) await route(rd);
    } catch (e) {
      console.warn("补充转发出错:", e);
    }
  }
}

/** 转给它的正文: "补充 (引用: 原话前 80 字): 这条说的"。 */
export function supplementText(core: Core, ev: Envelope): string {
  const ref = ev.reply ? core.store.bySeq(ev.reply.seq) : undefined;
  const quote = ref ? legacyText(ref).replace(/\s+/g, " ").trim() : "";
  const cut = quote.length > QUOTE_MAX ? `${quote.slice(0, QUOTE_MAX)}…` : quote;
  return `${SUPPLEMENT_MARK}${cut ? ` (引用: ${cut})` : ""}: ${legacyText(ev)}`;
}

// 同一任务只留一张回合卡 (#805): 补充往上找它接的是哪一回合, 最多找这么多层引用; 卡最多拆这么多张 (同 send.ts)
const ANCHOR_HOPS = 6;
const CARD_SLOTS = 5;
// 新 @ 并进上一回合 (#827): 上一回合自己又是并进去的, 往前最多追这么多回合
const MERGE_HOPS = 20;

/** 卡的时间线上插过的那几条 (补充与并进来的 @) 的 seq。 */
const insOf = (cards: MsgCard[]): number[] => cards.flatMap((c) => c.parts.flatMap((p) => (p.type === "note" && p.ins ? [p.ins] : [])));

/** 一回合还在的卡: key, key#2 ... */
function turnCards(core: Core, sid: string, key: string): MsgCard[] {
  return Array.from({ length: CARD_SLOTS }, (_, i) => core.store.byDedupe(`${sid}|${i ? `${key}#${i + 1}` : key}`)).flatMap((ev) => {
    const c = ev && !ev.deleted && ev.kind === "event" && ev.data.card ? parseMsgCard(ev.data.card) : null;
    return c && typeof c !== "string" ? [c] : [];
  });
}

/** 引用链往上: 引用的是本 Agent 的回合卡取那回合, 引用的消息自己起了回合取它; 都不是就是自己。 */
function quoteAnchor(core: Core, sid: string, seq: number, prefix: string): number {
  let cur = seq;
  for (let i = 0; i < ANCHOR_HOPS; i++) {
    const ev = core.store.bySeq(cur);
    const ref = ev?.reply ? core.store.bySeq(ev.reply.seq) : undefined;
    if (!ref || ref.deleted) break;
    if (ref.source?.id === sid && ref.dedupeKey?.startsWith(prefix)) {
      const n = Number(ref.dedupeKey.slice(prefix.length).split("#")[0]);
      return n > 0 ? n : seq;
    }
    if (core.store.byDedupe(`${sid}|${prefix}${ref.seq}`)) return ref.seq;
    cur = ref.seq;
  }
  return seq;
}

/**
 * 这条消息并进哪一回合: 先按引用链 (#805); 没接上且还没自己开卡时看本群上一次转发所在的回合 (#827),
 * 这条发出时它还在跑 (卡进行中或落定晚于这条, 还没卡时看转发记录) 经切点 agent.turn.merge 定并不并; 按发出时刻判, 何时问结果都一样。
 */
export async function turnAnchor(core: Core, g: CtxGrant, seq: number, prefix: string, depth = 0): Promise<number> {
  const sid = ctxSourceId(g.id);
  const quoted = quoteAnchor(core, sid, seq, prefix);
  if (quoted !== seq || depth >= MERGE_HOPS || core.store.byDedupe(`${sid}|${prefix}${seq}`)) return quoted;
  const ask = core.store.bySeq(seq);
  const room = ask && !ask.deleted ? groupOf(ask) : null;
  const prev = ask && room ? core.ctx.store.bridgeBefore(g.id, room, seq) : null;
  if (!ask || !room || !prev) return seq;
  const turn = await turnAnchor(core, g, prev.seq, prefix, depth + 1);
  const cards = turnCards(core, sid, `${prefix}${turn}`);
  if (insOf(cards).includes(seq)) return turn;
  const running = cards.length ? cards.some((c) => c.state === "going" || (c.face?.end ?? 0) > ask.ts) : prev.state === "queued" || ctxBridgeTurnOpen(prev, ask.ts);
  const reset = (g.delivered ?? 0) > prev.at && (g.delivered ?? 0) <= ask.ts;
  const x = { grant: g, channel: room, seq, by: senderUid(core, ask) ?? "", hop: hopOf(ask), turn, running, reset };
  return (await mergeTurn(core, x)).merge ? turn : seq;
}

/** 回合卡写到哪: 并进原回合时卡头沿用原卡标题 (还没卡时取起回合那条的), 第一次先在时间线插这条补充 (已插过不再写, 省一次写库)。 */
export async function turnTarget(core: Core, g: CtxGrant, room: string, seq: number, title: (seq: number) => string, prefix: string): Promise<{ key: string; head: Omit<TurnHead, "at">; anchor: number }> {
  const sid = ctxSourceId(g.id);
  const anchor = await turnAnchor(core, g, seq, prefix);
  const key = `${prefix}${anchor}`;
  if (anchor === seq) return { key, head: { title: title(seq), who: sid, src: seq }, anchor };
  const cards = turnCards(core, sid, key);
  const head = { title: cards[0]?.face?.title || title(anchor), who: sid, src: anchor };
  const ask = core.store.bySeq(seq);
  const done = insOf(cards).includes(seq);
  if (ask && !ask.deleted && !done) {
    const uid = senderUid(core, ask);
    const by = (uid && core.users.get(uid)?.display) || "";
    await postTurn(core, g, room, key, { op: "insert", seq, by, text: legacyText(ask), at: ask.ts }, head, anchor);
  }
  return { key, head, anchor };
}

/** 同一回合里别的几次转发 (起回合的那条与并进来的补充, 新 @) 还有没在跑完的: 与 seq 那次同一回调落定的不算。 */
function othersOpen(core: Core, g: CtxGrant, sid: string, key: string, anchor: number, seq: number, now: number): boolean {
  const cur = core.ctx.store.bridgeOf(g.id, seq);
  if (!cur) return false;
  return [...new Set([anchor, ...insOf(turnCards(core, sid, key))])].some((s) => {
    const b = s === seq ? null : core.ctx.store.bridgeOf(g.id, s);
    return !!b && (b.turn || b.mid) !== (cur.turn || cur.mid) && (b.state === "queued" || ctxBridgeTurnOpen(b, now));
  });
}

/** 回合卡走一步, 写进它该并进的那一回合 (service.reply 用); 落定要等这一回合里别的几次也跑完 (#827), 免得卡先写完成。 */
export async function postInTurn(core: Core, g: CtxGrant, room: string, seq: number, title: (seq: number) => string, prefix: string, step: TurnStep): Promise<boolean> {
  const t = await turnTarget(core, g, room, seq, title, prefix);
  if (step.op === "settle" && othersOpen(core, g, t.head.who, t.key, t.anchor, seq, Date.now())) return false;
  return postTurn(core, g, room, t.key, step, t.head, t.anchor);
}
