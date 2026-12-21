import { API_V1 } from "./constants";

// 工作区知识库 (#953, docs/design/workspace-knowledge.md): Agent 用外接令牌检索能引用出处的沉淀。
// 第一切片只有 AIOA 侧来源: topic (议题卡), handoff (自己的交接包); 机器侧 repo / pr 与群精选 pick 在后续片。
// 切点 ws.knowledge.sources 给来源列表, ws.knowledge.search 给命中; 都不建新表, 每次检索 0 行写。
export const PATH_CTX_KB = `${API_V1}/ctx/kb`;
export const KB_Q = { q: "q", source: "source", limit: "limit" } as const;
export const KB_SOURCES = ["topic", "handoff"] as const;
export type KbSource = (typeof KB_SOURCES)[number];
export const KB_SOURCE_LABEL: Record<KbSource, string> = { topic: "议题", handoff: "交接包" };
export const KB_LIMIT_DEFAULT = 8;
export const KB_LIMIT_MAX = 20;
export const KB_SNIPPET_MAX = 300;
export const KB_Q_MAX = 200;
export const KB_TERMS_MAX = 8;
export const ERR_KB_Q = "要给问句 q (最多 200 字)";
export const ERR_KB_SOURCE = "没有这个来源";

/** 一条命中: source 与 ref 拼成引用 [kb:<source>:<ref>]; at 是原处最后更新的毫秒; score 越大越靠前。 */
export type KbHit = { source: string; ref: string; title: string; snippet: string; at: number; score: number; room?: string };
export type KbSourceInfo = { id: string; name: string; ok: boolean };
export type CtxKbResult = { q: string; hits: KbHit[]; sources: KbSourceInfo[] };

/** 引用写法: Agent 回复里原样写, 两端后续片画成链接。 */
export const kbCite = (h: Pick<KbHit, "source" | "ref">): string => `[kb:${h.source}:${h.ref}]`;
const CITE = /\[kb:([a-z][a-z0-9_-]{0,31}):([^\]\s]{1,200})\]/g;
/** 从正文里找出全部引用, 按出现顺序, 不去重。 */
export function kbCites(text: string): { source: string; ref: string }[] {
  return [...text.matchAll(CITE)].map((m) => ({ source: m[1]!, ref: m[2]! }));
}

/** 问句切词: 按空白切, 小写, 去重, 最多 KB_TERMS_MAX 个。 */
export function kbTerms(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, KB_TERMS_MAX);
}

/** 每个词都出现才算命中; 分数 = 各词出现次数之和, 标题里出现的再加倍; 没命中给 0。 */
export function kbScore(terms: readonly string[], title: string, body: string): number {
  if (!terms.length) return 0;
  const t = title.toLowerCase();
  const b = body.toLowerCase();
  let score = 0;
  for (const w of terms) {
    const n = count(t, w) * 2 + count(b, w);
    if (!n) return 0;
    score += n;
  }
  return score;
}

const count = (s: string, w: string): number => {
  let n = 0;
  for (let i = s.indexOf(w); i >= 0; i = s.indexOf(w, i + w.length)) n++;
  return n;
};

/** 摘录: 从第一个词出现处往前留一点, 截到 KB_SNIPPET_MAX 字, 截了的两头加省略号。 */
export function kbSnippet(body: string, terms: readonly string[]): string {
  const flat = body.replace(/\s+/g, " ").trim();
  if (flat.length <= KB_SNIPPET_MAX) return flat;
  const low = flat.toLowerCase();
  const first = Math.min(...terms.map((w) => low.indexOf(w)).filter((i) => i >= 0), flat.length);
  const start = Math.max(0, Math.min(first - 40, flat.length - KB_SNIPPET_MAX));
  const cut = flat.slice(start, start + KB_SNIPPET_MAX);
  return `${start > 0 ? "…" : ""}${cut}${start + KB_SNIPPET_MAX < flat.length ? "…" : ""}`;
}

/** 合并排序: 分数高的在前, 同分新的在前, 再按引用定序; 截到 limit。 */
export function kbRank(hits: readonly KbHit[], limit: number): KbHit[] {
  return [...hits].sort((a, b) => b.score - a.score || b.at - a.at || kbCite(a).localeCompare(kbCite(b))).slice(0, limit);
}

/** 查询参数: q 必填; source 逗号分隔, 不给是全部可用的; limit 夹到 1..KB_LIMIT_MAX。 */
export function parseKbQuery(sp: URLSearchParams): { q: string; sources?: string[]; limit: number } | { error: string } {
  const q = (sp.get(KB_Q.q) ?? "").trim();
  if (!q || q.length > KB_Q_MAX) return { error: ERR_KB_Q };
  const raw = sp.get(KB_Q.source);
  const sources = raw ? [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))] : undefined;
  const n = Math.floor(Number(sp.get(KB_Q.limit) ?? KB_LIMIT_DEFAULT));
  const limit = Number.isFinite(n) && n > 0 ? Math.min(n, KB_LIMIT_MAX) : KB_LIMIT_DEFAULT;
  return { q, ...(sources?.length ? { sources } : {}), limit };
}

// 第二切片 (#953): 群里的引用。Agent 发的正文里的 [kb:来源:引用] 由服务端经切点 ws.knowledge.cite 按发消息那把令牌核对后挂进 data.kb;
// 群里看到的不多于本来能看的: 议题要令牌读得到且就在发到的群才 ok (带标题), 交接包与别的群的议题只给 ok: false。
export const KB_CITES_MAX = 8;
export type KbRef = { source: string; ref: string; ok: boolean; title?: string; room?: string; topic?: number };

/** 正文里的引用, 去重保序, 最多 KB_CITES_MAX 个。 */
export function kbRefsOf(text: string): { source: string; ref: string }[] {
  const seen = new Set<string>();
  return kbCites(text)
    .filter((c) => (seen.has(kbCite(c)) ? false : (seen.add(kbCite(c)), true)))
    .slice(0, KB_CITES_MAX);
}

// 第三切片 (#953): 两端怎么画 data.kb。正文不改; 气泡下一行: ok 的议题画成可点的引用 (标题), 其余只计数成一行弱提示, 不露来源, id 与内容。安卓 proto/KbRefs.kt 同一规则。
export const KB_CHIP_LABEL = "引用";
export const kbHiddenText = (n: number): string => `另有 ${n} 条引用不可见`;
export type KbChip = { room: string; topic: number; title: string };
export function kbChips(refs: readonly KbRef[] | undefined): { shown: KbChip[]; hidden: number } {
  const shown: KbChip[] = [];
  const seen = new Set<string>();
  let hidden = 0;
  for (const r of refs ?? []) {
    if (r.ok && r.source === "topic" && r.room && typeof r.topic === "number" && r.title) {
      const k = `${r.room}/${r.topic}`;
      if (!seen.has(k)) (seen.add(k), shown.push({ room: r.room, topic: r.topic, title: r.title }));
    } else hidden++;
  }
  return { shown, hidden };
}
