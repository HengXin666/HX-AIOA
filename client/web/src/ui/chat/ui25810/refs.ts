import type { TopicLink } from "@hx-aioa/protocol";

// #25810: 结论里的重点一句与关联 (issue / PR / 议题)。卡上优先用结构化字段 (topic.links, 提案 card.headline);
// 老数据没有时从结论文字兜底解析: 去掉 "已完成:" 这类前缀, 取第一个分句 (去掉括号里的旁注), 其余是细节
export type RefState = "open" | "merged" | "closed" | "draft";
export type LinkRef = { kind: "pr" | "issue"; n: number; url: string; title?: string; state?: RefState };
export type TopicNo = { id: number };
const REPO = "https://github.com/HengXin666/HX-AIOA";

export function linkRefs(links: readonly (TopicLink & { state?: RefState })[] | undefined, text: string): LinkRef[] {
  const out = new Map<string, LinkRef>();
  for (const l of links ?? []) {
    const m = /\/(pull|issues)\/(\d+)/.exec(l.url);
    if (!m || (l.kind !== "pr" && l.kind !== "issue")) continue;
    out.set(`${l.kind}${m[2]}`, { kind: l.kind, n: Number(m[2]), url: l.url, ...(l.title ? { title: l.title } : {}), ...(l.state ? { state: l.state } : {}) });
  }
  for (const m of text.matchAll(/\b(PR|issue)\s*#\s*(\d{1,5})(?:\s*\/\s*#(\d{1,5}))*/gi)) {
    const kind = m[1]!.toLowerCase() === "pr" ? "pr" : "issue";
    for (const n of m[0].match(/\d{1,5}/g) ?? []) {
      const k = `${kind}${n}`;
      if (!out.has(k) && !out.has(`${kind === "pr" ? "issue" : "pr"}${n}`)) out.set(k, { kind, n: Number(n), url: `${REPO}/${kind === "pr" ? "pull" : "issues"}/${n}` });
    }
  }
  return [...out.values()];
}

/** 结论里的议题号: 5 位以上的裸 #号 (群消息 seq 同号段), 去重保序。 */
export const topicNos = (text: string): number[] => [...new Set([...text.matchAll(/(?<![\w/])#(\d{5,})/g)].map((m) => Number(m[1])))];

const PREFIX = /^\s*(已完成|已结|完成|结论)\s*[:：]\s*/;
export function headlineOf(conclusion: string, given?: string): { verdict: string | null; headline: string; rest: string } {
  const verdict = PREFIX.exec(conclusion)?.[1] ?? null;
  const body = conclusion.replace(PREFIX, "");
  if (given) return { verdict, headline: given, rest: body };
  const first = (body.split(/[;；。\n]/)[0] ?? body).replace(/[（(][^）)]*([）)]|$)/g, "").trim();
  let head = first;
  if (head.length > 46) {
    const parts = head.split(/[，,]/);
    head = "";
    for (const p of parts) {
      head = head ? `${head}，${p}` : p;
      if (head.length >= 18) break;
    }
  }
  return { verdict, headline: head.trim(), rest: body };
}
// "@ 后 5 分钟没开工 (网关收下了, 上游一直没开始), 换一位或请接入它的人看下网关" → 重点 / 原因 / 建议
export function splitReason(reason: string): { head: string; cause: string; next: string } {
  const m = /^(.*?)\s*[（(]([^）)]*)[）)]\s*[,，]?\s*(.*)$/.exec(reason);
  if (m) return { head: m[1]!.trim(), cause: m[2]!.trim(), next: m[3]!.trim() };
  const [head, ...rest] = reason.split(/[,，]\s*/);
  return { head: (head ?? reason).trim(), cause: "", next: rest.join("，") };
}
