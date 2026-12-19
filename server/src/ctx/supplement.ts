import { CTX_MENTION_PREFIX, ctxHearsMention, ctxMention, type Envelope } from "@hx-aioa/protocol";
import { hopOf, senderUid } from "../bots";
import type { Core } from "../core";
import { legacyText } from "../legacy";
import { groupOf } from "../store";
import { supplementMention } from "./grant-points";
import { mentionAllowed } from "./mention";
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
