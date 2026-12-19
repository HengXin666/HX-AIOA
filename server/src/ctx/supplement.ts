import { CTX_MENTION_PREFIX, ctxHearsMention, ctxMention, ctxSourceId, parseMsgCard, type CtxGrant, type Envelope, type FileRef, type TurnHead, type TurnStep } from "@hx-aioa/protocol";
import { fileOf } from "../files/store";
import { hopOf, senderUid } from "../bots";
import type { Core } from "../core";
import { legacyText } from "../legacy";
import { groupOf } from "../store";
import { supplementMention } from "./grant-points";
import { mentionAllowed } from "./mention";
import { postTurn } from "./send";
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

/** 转给它的正文: 只 @ 了它自己时去掉 "@名字" (按整个名字, 后面须是空白, 标点或结尾, "@Hark2" 与不带 @ 的同名文字都不算); 还 @ 了别人 (others) 时原样。 */
export const dropSelfMention = (text: string, name: string, others = false): string => (others ? text : text.replace(new RegExp(`@${name.replace(RE_SPECIAL, "\\$&")}(?=$|[\\s,.!?，。:：])\\s*`, "g"), "").trim());

/** 要随 @ 转过去的附件 (#691): 这条消息自带的, 加上它直接引用的同群那条带的 (客户端发图时不能同时 @, 引用图片再 @ 是带图的常见做法)。 */
export function attachedFiles(core: Core, ev: Envelope): FileRef[] {
  const quoted = ev.reply ? core.store.bySeq(ev.reply.seq) : null;
  const refs = [fileOf(ev), quoted && groupOf(quoted) === groupOf(ev) ? fileOf(quoted) : undefined];
  return refs.filter((f): f is FileRef => Boolean(f));
}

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

/** 这条消息并进哪一回合: 引用链往上, 引用的是本 Agent 的回合卡取那回合, 引用的消息自己起了回合取它; 都不是就是自己。 */
export function turnAnchor(core: Core, sid: string, seq: number, prefix: string): number {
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

/** 回合卡写到哪: 并进原回合时卡头沿用原卡标题, 第一次先在时间线插这条补充 (已插过不再写, 省一次写库)。 */
export async function turnTarget(core: Core, g: CtxGrant, room: string, seq: number, title: string, prefix: string): Promise<{ key: string; head: Omit<TurnHead, "at">; anchor: number }> {
  const sid = ctxSourceId(g.id);
  const anchor = turnAnchor(core, sid, seq, prefix);
  const key = `${prefix}${anchor}`;
  if (anchor === seq) return { key, head: { title, who: sid, src: seq }, anchor };
  const cards = Array.from({ length: CARD_SLOTS }, (_, i) => core.store.byDedupe(`${sid}|${i ? `${key}#${i + 1}` : key}`)).flatMap((ev) => {
    const c = ev && !ev.deleted && ev.kind === "event" && ev.data.card ? parseMsgCard(ev.data.card) : null;
    return c && typeof c !== "string" ? [c] : [];
  });
  const head = { title: cards[0]?.face?.title || title, who: sid, src: anchor };
  const ask = core.store.bySeq(seq);
  const done = cards.some((c) => c.parts.some((p) => p.type === "note" && p.ins === seq));
  if (ask && !ask.deleted && !done) {
    const uid = senderUid(core, ask);
    const by = (uid && core.users.get(uid)?.display) || "";
    await postTurn(core, g, room, key, { op: "insert", seq, by, text: legacyText(ask), at: ask.ts }, head, anchor);
  }
  return { key, head, anchor };
}

/** 回合卡走一步, 写进它该并进的那一回合 (service.reply 用)。 */
export async function postInTurn(core: Core, g: CtxGrant, room: string, seq: number, title: string, prefix: string, step: TurnStep): Promise<boolean> {
  const t = await turnTarget(core, g, room, seq, title, prefix);
  return postTurn(core, g, room, t.key, step, t.head, t.anchor);
}

/** 一回合的最后一条回复: 回合卡 (含拆出的几张) 里最后一段正文。 */
export function turnOutput(core: Core, gid: string, seq: number, prefix: string): string {
  const key = `${ctxSourceId(gid)}|${prefix}${seq}`;
  let last = "";
  for (let i = 0; i < CARD_SLOTS; i++) {
    const ev = core.store.byDedupe(i ? `${key}#${i + 1}` : key);
    const card = ev && !ev.deleted && ev.kind === "event" ? ev.data.card : undefined;
    for (const p of card?.parts ?? []) if (p.type === "markdown" && p.text.trim()) last = p.text;
  }
  return last;
}
