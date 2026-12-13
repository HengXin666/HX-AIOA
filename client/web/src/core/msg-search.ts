// 消息搜索 (#416, 对照安卓 HomeSearch / GroupSearch): 在本地已加载的消息里按正文与附件名找, 不区分大小写; 纯函数, 自测 msg-search.check.ts

import { messageText } from "@hx-aioa/protocol";

export const SEARCH_MIN = 2;
export const SEARCH_LIMIT = 30;
const SNIPPET_BEFORE = 12;
const SNIPPET_LEN = 60;

type Hit = { channel: string; seq: number; ts: number; from: string; text: string; file?: string };
export type SearchHit = Hit & { snippet: string };
type MsgLike = { seq: number; ts: number; kind: string; channel?: string; deleted?: unknown; source: { name: string }; data?: unknown };

const textOf = (m: MsgLike): string => messageText(m.kind, (m.data ?? {}) as { title?: string; summary?: string });

/** 命中处前后截一段, 合成一行; 前面截掉的加 "…"。 */
export function snippet(text: string, q: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  const at = one.toLowerCase().indexOf(q.toLowerCase());
  const from = Math.max(0, at - SNIPPET_BEFORE);
  const chars = [...one.slice(from)];
  const body = chars.slice(0, SNIPPET_LEN).join("");
  return `${from > 0 ? "…" : ""}${body}${chars.length > SNIPPET_LEN ? "…" : ""}`;
}

/** 多个会话已加载的消息里找; 新的在前, 最多 limit 条; 关键词不到 SEARCH_MIN 个字不找。 */
export function searchMessages(threads: readonly { channel: string; items: readonly MsgLike[] }[], query: string, limit = SEARCH_LIMIT): SearchHit[] {
  const q = query.trim().toLowerCase();
  if ([...q].length < SEARCH_MIN) return [];
  const hits: SearchHit[] = [];
  for (const t of threads) {
    for (const m of t.items) {
      if (m.deleted || m.kind === "task") continue;
      const text = textOf(m);
      const file = (m.data as { file?: { name?: string } } | undefined)?.file?.name;
      const inText = text.toLowerCase().includes(q);
      const inFile = Boolean(file?.toLowerCase().includes(q));
      if (!inText && !inFile) continue;
      hits.push({ channel: t.channel, seq: m.seq, ts: m.ts, from: m.source.name, text, ...(file ? { file } : {}), snippet: inText ? snippet(text, q) : file! });
    }
  }
  return hits.sort((a, b) => b.ts - a.ts).slice(0, limit);
}
