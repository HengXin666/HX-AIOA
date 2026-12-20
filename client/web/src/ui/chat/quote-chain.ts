import { chats } from "../../core/chats";
import { ctx } from "../../core/ctx";
import type { QuoteChain } from "./quote-mention";

/** 本群的引用链 (#861): 按 seq 取已加载的群消息; Agent 的名字先用在读列表的, 再用它发过的消息上的来源名。 */
export function quoteChain(channel: string): QuoteChain {
  const items = chats.thread(channel)?.items ?? [];
  const bySeq = new Map(items.map((m) => [m.seq, m]));
  return {
    get: (seq) => {
      const m = bySeq.get(seq);
      return m && !m.deleted ? { from: m.source.id, ...(m.mentions ? { mentions: m.mentions } : {}), ...(m.reply ? { replySeq: m.reply.seq } : {}) } : undefined;
    },
    name: (id) => ctx.chatBots(channel)?.find((b) => b.id === id)?.name ?? items.find((m) => m.source.id === id)?.source.name,
  };
}
