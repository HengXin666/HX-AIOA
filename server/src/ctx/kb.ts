import { KB_CITES_MAX, KB_SOURCES, kbRefsOf, type KbRef, KB_SOURCE_LABEL, ERR_KB_SOURCE, ctxSourceId, kbRank, kbScore, kbSnippet, kbTerms, parseKbQuery, type CtxGrant, type CtxKbResult, type KbHit, type KbSourceInfo, type Topic } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { json } from "../http";
import { listTopics } from "../topic/service";
import { kbPoint } from "./grant-points";
import { bad, guardedReader } from "./read";
import { handoffOf } from "./register";
import type { CtxReq } from "./route";
import { topicReach, type TopicReach } from "./topic-scope";
import { CtxReader } from "./view";

// 工作区知识库第一切片 (#953, docs/design/workspace-knowledge.md 第 5, 6 节): AIOA 侧 topic 与 handoff, 不建新表, 每次 0 行写。
// 权限: 群与议题同 hxaioa ctx read (CtxScope + agent.read.guard, 议题范围令牌只看它的议题); 交接包只有自己的。

/** ws.knowledge.sources 的 core: 内置来源都可用。 */
const sourcesCore = async (): Promise<{ sources: KbSourceInfo[] }> => ({ sources: KB_SOURCES.map((id) => ({ id, name: KB_SOURCE_LABEL[id], ok: true })) });

const topicBody = (t: Topic): string => [t.card.goal, t.card.now, t.card.story, t.card.conclusion].filter(Boolean).join("\n");

async function topicHits(core: Core, g: CtxGrant, rooms: readonly string[], terms: readonly string[], reach: TopicReach | null): Promise<KbHit[]> {
  const me = ctxSourceId(g.id);
  const out: KbHit[] = [];
  for (const room of rooms) {
    const { topics } = await listTopics(core, room, me, true, me);
    for (const t of topics) {
      if (reach && !reach.stream && !reach.topics.has(t.id)) continue;
      const body = topicBody(t);
      const score = kbScore(terms, t.title, body);
      if (score) out.push({ source: "topic", ref: String(t.id), title: t.title, snippet: kbSnippet(body || t.title, terms), at: t.last || t.at, score, room });
    }
  }
  return out;
}

function handoffHits(core: Core, g: CtxGrant, terms: readonly string[]): KbHit[] {
  const h = handoffOf(core, g);
  if (!h) return [];
  const parts: [string, string][] = [["关键结论", h.conclusions], ["长期记忆", h.memory]];
  return parts.flatMap(([title, body]) => {
    const score = body ? kbScore(terms, title, body) : 0;
    return score ? [{ source: "handoff", ref: g.id, title, snippet: kbSnippet(body, terms), at: h.updated, score }] : [];
  });
}

/** ws.knowledge.search 的 core: 按来源扇出, 合并排序截断。 */
const searchCore = (core: Core, reach: TopicReach | null) => async (x: { grant: CtxGrant; q: string; sources: string[]; rooms: string[]; limit: number }) => {
  const terms = kbTerms(x.q);
  const hits = [...(x.sources.includes("topic") ? await topicHits(core, x.grant, x.rooms, terms, reach) : []), ...(x.sources.includes("handoff") ? handoffHits(core, x.grant, terms) : [])];
  return { hits: kbRank(hits, x.limit) };
};

/** GET /api/v1/ctx/kb?q=&source=&limit= (外接令牌)。 */
export async function kbSearch(c: CtxReq): Promise<Response> {
  const p = parseKbQuery(c.url.searchParams);
  if ("error" in p) throw bad(p.error);
  const { sources } = await kbPoint(c.core, "ws.knowledge.sources", { grant: c.grant }, sourcesCore);
  const usable = sources.filter((s) => s.ok).map((s) => s.id);
  if (p.sources?.some((s) => !sources.some((x) => x.id === s))) throw bad(ERR_KB_SOURCE);
  const want = p.sources ? usable.filter((s) => p.sources!.includes(s)) : usable;
  const rd = await guardedReader(c);
  const rooms = [...(rd.guard?.only ?? [])].filter((r) => rd.sees(r)).sort();
  const reach = await topicReach(c.core, c.grant);
  const { hits } = await kbPoint(c.core, "ws.knowledge.search", { grant: c.grant, q: p.q, sources: want, rooms, limit: p.limit }, searchCore(c.core, reach));
  return json({ q: p.q, hits: hits.slice(0, p.limit), sources } satisfies CtxKbResult);
}

/** ws.knowledge.cite 的 core (#953 第二切片): 同群且这把令牌读得到的议题才 ok 带标题; 其余一律 ok: false, 不带任何内容。 */
const citeCore = (core: Core, reach: TopicReach | null) => async (x: { grant: CtxGrant; room: string; cites: { source: string; ref: string }[] }): Promise<{ refs: KbRef[] }> => ({
  refs: x.cites.map((c) => {
    const no: KbRef = { source: c.source, ref: c.ref, ok: false };
    if (c.source !== "topic" || !/^\d+$/.test(c.ref)) return no;
    const t = core.chats.topics.get(Number(c.ref));
    if (!t || t.room !== x.room) return no;
    if (!new CtxReader(core, x.grant, undefined, reach).sees(t.room) || (reach && !reach.stream && !reach.topics.has(t.id))) return no;
    return { ...no, ok: true, title: t.title, room: t.room, topic: t.id };
  }),
});

/** 发进群的正文带引用时算 data.kb; 没有引用给 undefined (不挂字段)。ctx send 与桥接回合卡共用。 */
export async function kbRefsForSend(core: Core, grant: CtxGrant, room: string, text: string): Promise<KbRef[] | undefined> {
  const cites = kbRefsOf(text);
  if (!cites.length) return undefined;
  const reach = await topicReach(core, grant);
  const { refs } = await kbPoint(core, "ws.knowledge.cite", { grant, room, cites }, citeCore(core, reach));
  return refs.length ? refs.slice(0, KB_CITES_MAX) : undefined;
}
