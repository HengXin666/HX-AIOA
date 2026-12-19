import { CTX_MENTION_PREFIX, ctxHearsMention, ctxSupplement, type Envelope } from "@hx-aioa/protocol";
import { hopOf } from "../bots";
import type { Core } from "../core";
import { legacyText } from "../legacy";
import { groupOf } from "../store";
import { mentionAllowed } from "./mention";
import type { CtxReader } from "./view";

// 补充 (#778): 人引用了一条 @ 外接 Agent 的消息 (或它自己的回复), 没再 @ 它, 也转给它; 转过去的正文开头标明是补充, 带上引用的那条
export const SUPPLEMENT_MARK = "补充";
const QUOTE_MAX = 80;

/** 这条消息算谁的补充: 被引用那条里 @ 的外接令牌与发它的外接令牌, 去掉已经 @ 了的 (skip)。只认人说的 (hop 0)。 */
export function supplementIds(core: Core, ev: Envelope, skip: Set<string>): string[] {
  if (!ev.reply || ev.deleted || hopOf(ev)) return [];
  const ref = core.store.bySeq(ev.reply.seq);
  if (!ref || groupOf(ref) !== groupOf(ev)) return [];
  const ids = [...(ref.mentions ?? []), ref.source?.id ?? ""].filter((m) => m.startsWith(CTX_MENTION_PREFIX)).map((m) => m.slice(CTX_MENTION_PREFIX.length));
  return [...new Set(ids)].filter((id) => !skip.has(id) && ctxSupplement(ev, ref, id));
}

/** 补充照普通 @ 的门槛: 听 @, 发的人能 @ 它, 它看得到这个群这条。 */
export function heardSupplement(rd: CtxReader, ev: Envelope): boolean {
  return ctxHearsMention(rd.grant) && mentionAllowed(rd.core, rd.grant, ev) && rd.sees(groupOf(ev) ?? undefined) && rd.msg(ev) !== null;
}

/** 转给它的正文: "补充 (引用: 原话前 80 字): 这条说的"。 */
export function supplementText(core: Core, ev: Envelope): string {
  const ref = ev.reply ? core.store.bySeq(ev.reply.seq) : undefined;
  const quote = ref ? legacyText(ref).replace(/\s+/g, " ").trim() : "";
  const cut = quote.length > QUOTE_MAX ? `${quote.slice(0, QUOTE_MAX)}…` : quote;
  return `${SUPPLEMENT_MARK}${cut ? ` (引用: ${cut})` : ""}: ${legacyText(ev)}`;
}
