import { CTX_MENTION_PREFIX, isNudgeNote, ctxBridgeTurnOpen, ctxHearsMention, ctxMention, ctxSourceId, type CtxGrant, type Envelope, type FileRef, type MsgCard, type TurnHead, type TurnStep } from "@hx-aioa/protocol";
import { fileOf } from "../files/store";
import { hopOf, senderUid } from "../bots";
import type { Core } from "../core";
import { eventText } from "../event-text";
import { groupOf } from "../store";
import { mergeTurn, supplementMention } from "./grant-points";
import { mentionAllowed } from "./mention";
import { postTurn } from "./send";
import { loadTurn } from "./turn-store";
import { CtxReader } from "./view";

// 补充 (#778): 人引用了一条 @ 外接 Agent 的消息 (或它自己的回复), 没再 @ 它, 也转给它; 算不算过切点 agent.mention.supplement,
// 转过去走 agent.mention.forward, 正文开头标明是补充并带上引用的那条
export const SUPPLEMENT_MARK = "补充";
const QUOTE_MAX = 80;

/** 范围令牌接了账号才能每群新开对话; 单群令牌与只给了 Agent 的接法都进接入时那一个。 */
export const ownSessions = (g: CtxGrant): boolean => g.scope.kind !== "room" && !!g.target?.accountId;
const RE_SPECIAL = /[.*+?^${}()|[\]\\]/g;
// 桥接一回合正文那条消息的 dedupeKey 前缀 (加 @ 那条的 seq)
export const TURN_KEY = "bridge:";

// 回合卡卡头: 那条 @ 开头的 @名字 去掉; 取不到正文时的标题
const LEAD_MENTIONS = /^(@\S+\s*)+/;
const TURN_TITLE = "回复";
// 工作流 (#819) 发的 @ 带 flow 标记, fresh 的进新对话
export const flowMark = (ev: Envelope) => (ev.kind === "event" ? ev.data.flow : undefined);
export const titleOf = (ev?: Envelope | null): string => (ev && !ev.deleted ? eventText(ev) : "").split("\n")[0]!.replace(LEAD_MENTIONS, "").trim() || TURN_TITLE;
/** 转给它的正文: 只 @ 了它自己时去掉 "@名字" (按整个名字, 后面须是空白, 标点或结尾, "@Hark2" 与不带 @ 的同名文字都不算); 还 @ 了别人 (others) 时原样。 */
export const dropSelfMention = (text: string, name: string, others = false): string => (others ? text : text.replace(new RegExp(`@${name.replace(RE_SPECIAL, "\\$&")}(?=$|[\\s,.!?，。:：])\\s*`, "g"), "").trim());

/** 要随 @ 转过去的附件 (#691): 这条消息自带的, 加上它直接引用的同群那条带的 (客户端发图时不能同时 @, 引用图片再 @ 是带图的常见做法)。 */
export async function attachedFiles(core: Core, ev: Envelope): Promise<FileRef[]> {
  const quoted = ev.reply ? await core.store.bySeq(ev.reply.seq) : null;
  const refs = [fileOf(ev), quoted && groupOf(quoted) === groupOf(ev) ? fileOf(quoted) : undefined];
  return refs.filter((f): f is FileRef => Boolean(f));
}

/** 落库后: 被引用那条里 @ 的与发它的外接令牌 (去掉这条已 @ 的 skip), 逐个问切点, 算补充且照 @ 的门槛听得到的交给 route。 */
export async function routeSupplements(core: Core, ev: Envelope, skip: Set<string>, route: (rd: CtxReader) => Promise<void>): Promise<void> {
  if (!ev.reply || ev.deleted) return;
  const ref = await core.store.bySeq(ev.reply.seq);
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
      if (ctxHearsMention(g) && mentionAllowed(core, g, ev) && rd.sees(room) && await rd.msg(ev) !== null) await route(rd);
    } catch (e) {
      console.warn("补充转发出错:", e);
    }
  }
}

/** 转给它的正文: "补充 (引用: 原话前 80 字): 这条说的"。 */
export async function supplementText(core: Core, ev: Envelope): Promise<string> {
  const ref = ev.reply ? await core.store.bySeq(ev.reply.seq) : undefined;
  const quote = ref ? eventText(ref).replace(/\s+/g, " ").trim() : "";
  const cut = quote.length > QUOTE_MAX ? `${quote.slice(0, QUOTE_MAX)}…` : quote;
  return `${SUPPLEMENT_MARK}${cut ? ` (引用: ${cut})` : ""}: ${eventText(ev)}`;
}

// 同一任务只留一张回合卡 (#805): 补充往上找它接的是哪一回合, 最多找这么多层引用; 卡最多拆这么多张 (同 send.ts)
const ANCHOR_HOPS = 6;
const CARD_SLOTS = 5;
// 新 @ 并进上一回合 (#827): 上一回合自己又是并进去的, 往前最多追这么多回合
const MERGE_HOPS = 20;

/** 卡的时间线上插过的那几条 (补充与并进来的 @) 的 seq; 在忙时拦下没转的催促 (#2350) 不算并进来。 */
const insOf = (cards: MsgCard[]): number[] => cards.flatMap((c) => c.parts.flatMap((p) => (p.type === "note" && p.ins && !isNudgeNote(p) ? [p.ins] : [])));

/** 一回合还在的卡: key, key#2 ... (经切点 agent.turn.load, 进行中的可能在插件后端)。 */
async function turnCards(core: Core, g: CtxGrant, room: string, sid: string, key: string): Promise<MsgCard[]> {
  return (await loadTurn(core, { grant: g, room, sid, key })).slice(0, CARD_SLOTS).map((s) => s.card);
}

/** 这一回合有没有卡 (存在哪都算, ev 里撤回的也算, 同改之前按去重键判)。 */
const hasTurn = async (core: Core, g: CtxGrant, room: string, sid: string, key: string): Promise<boolean> => !!await core.store.byDedupe(`${sid}|${key}`) || (await loadTurn(core, { grant: g, room, sid, key })).length > 0;

/** 引用链往上: 引用的是本 Agent 的回合卡取那回合, 引用的消息自己起了回合取它; 都不是就是自己。 */
async function quoteAnchor(core: Core, g: CtxGrant, sid: string, seq: number, prefix: string): Promise<number> {
  let cur = seq;
  for (let i = 0; i < ANCHOR_HOPS; i++) {
    const ev = await core.store.bySeq(cur);
    const ref = ev?.reply ? await core.store.bySeq(ev.reply.seq) : undefined;
    if (!ref || ref.deleted) break;
    if (ref.source?.id === sid && ref.dedupeKey?.startsWith(prefix)) {
      const n = Number(ref.dedupeKey.slice(prefix.length).split("#")[0]);
      return n > 0 ? n : seq;
    }
    const room = groupOf(ref);
    if (room && (await hasTurn(core, g, room, sid, `${prefix}${ref.seq}`))) return ref.seq;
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
  const quoted = await quoteAnchor(core, g, sid, seq, prefix);
  const at = await core.store.bySeq(seq);
  const here = at ? groupOf(at) : null;
  if (quoted !== seq || depth >= MERGE_HOPS || (here && (await hasTurn(core, g, here, sid, `${prefix}${seq}`)))) return quoted;
  const ask = at;
  const room = ask && !ask.deleted ? groupOf(ask) : null;
  const prev = ask && room ? core.ctx.store.bridgeBefore(g.id, room, seq) : null;
  if (!ask || !room || !prev) return seq;
  const turn = await turnAnchor(core, g, prev.seq, prefix, depth + 1);
  const cards = await turnCards(core, g, room, sid, `${prefix}${turn}`);
  if (insOf(cards).includes(seq)) return turn;
  const running = cards.length ? cards.some((c) => c.state === "going" || (c.face?.end ?? 0) > ask.ts) : prev.state === "queued" || ctxBridgeTurnOpen(prev, ask.ts);
  const reset = (g.delivered ?? 0) > prev.at && (g.delivered ?? 0) <= ask.ts;
  const x = { grant: g, channel: room, seq, by: senderUid(core, ask) ?? "", hop: hopOf(ask), turn, running, reset };
  return (await mergeTurn(core, x)).merge ? turn : seq;
}

/** 回合卡写到哪: 并进原回合时卡头沿用原卡标题 (还没卡时取起回合那条的), 第一次先在时间线插这条补充 (已插过不再写, 省一次写库)。 */
export async function turnTarget(core: Core, g: CtxGrant, room: string, seq: number, title: (seq: number) => Promise<string>, prefix: string): Promise<{ key: string; head: Omit<TurnHead, "at">; anchor: number }> {
  const sid = ctxSourceId(g.id);
  const anchor = await turnAnchor(core, g, seq, prefix);
  const key = `${prefix}${anchor}`;
  if (anchor === seq) return { key, head: { title: await title(seq), who: sid, src: seq }, anchor };
  const cards = await turnCards(core, g, room, sid, key);
  const head = { title: cards[0]?.face?.title || (await title(anchor)), who: sid, src: anchor };
  const ask = await core.store.bySeq(seq);
  const done = insOf(cards).includes(seq);
  if (ask && !ask.deleted && !done) {
    const uid = senderUid(core, ask);
    const by = (uid && core.users.get(uid)?.display) || "";
    // 补充是人说的, 网关会话里重建不出来 (#1350): 这一步原地落库
    await postTurn(core, g, room, key, { op: "insert", seq, by, ...(uid ? { uid } : {}), text: eventText(ask), at: ask.ts }, head, anchor, Date.now(), { durable: true });
  }
  return { key, head, anchor };
}

/** 同一回合里别的几次转发 (起回合的那条与并进来的补充, 新 @) 还有没在跑完的: 与 seq 那次同一回调落定的不算。 */
async function othersOpen(core: Core, g: CtxGrant, room: string, sid: string, key: string, anchor: number, seq: number, now: number): Promise<boolean> {
  const cur = core.ctx.store.bridgeOf(g.id, seq);
  if (!cur) return false;
  return [...new Set([anchor, ...insOf(await turnCards(core, g, room, sid, key))])].some((s) => {
    const b = s === seq ? null : core.ctx.store.bridgeOf(g.id, s);
    return !!b && (b.turn || b.mid) !== (cur.turn || cur.mid) && (b.state === "queued" || ctxBridgeTurnOpen(b, now));
  });
}

/** 回合卡走一步, 写进它该并进的那一回合 (service.reply 用); 落定要等这一回合里别的几次也跑完 (#827), 免得卡先写完成。 */
export async function postInTurn(core: Core, g: CtxGrant, room: string, seq: number, title: (seq: number) => Promise<string>, prefix: string, step: TurnStep): Promise<boolean> {
  const t = await turnTarget(core, g, room, seq, title, prefix);
  if (step.op === "settle" && (await othersOpen(core, g, room, t.head.who, t.key, t.anchor, seq, Date.now()))) return false;
  return postTurn(core, g, room, t.key, step, t.head, t.anchor);
}

/** 一回合的最后一条回复: 回合卡 (含拆出的几张, 经切点 agent.turn.load) 里最后一段正文; keep 给了只取它认的段。 */
export async function turnOutput(core: Core, b: { gid: string; seq: number; room: string }, prefix: string, keep: (text: string) => boolean = () => true): Promise<string> {
  const g = core.ctx.store.grant(b.gid);
  if (!g) return "";
  let last = "";
  for (const s of (await loadTurn(core, { grant: g, room: b.room, sid: ctxSourceId(b.gid), key: `${prefix}${b.seq}` })).slice(0, CARD_SLOTS)) {
    if (s.ev.deleted) continue;
    for (const p of s.card.parts) if (p.type === "markdown" && p.text.trim() && keep(p.text)) last = p.text;
  }
  return last;
}
