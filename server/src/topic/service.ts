import { CTX_MENTION_PREFIX, ctxScopeTopic, ctxSourceId, TOPIC_COLLECT_MAX, TOPIC_PEOPLE_MAX, defaultPriority, topicApply, topicCardKey, topicCardText, topicEndKey, topicRevert, type Envelope, type EventData, type SourceRef, type Topic, type TopicAnchor, type TopicCandidate, type TopicClose, type TopicCreate, type TopicEdit, type TopicList, type TopicPatch, type TopicPerson, type TopicSaved, type TopicWriter, type CtxGrant } from "@hx-aioa/protocol";
import { isBotSource } from "../bots";
import { refOf } from "../chat";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { groupOf, type TopicStatRow } from "../store";
import { textToEventData } from "../event-text";
import { effectiveRepoUrl } from "../repo/points";
import { stampPart } from "../context/service";
import { filesPart } from "../space/service";
import { collectAnchor, composeContext, conclusionCard, orderTopics, topicRows, topicSettled } from "./points";
import { fillSources, markProgress, trackGate, waitNotice } from "./track";

// 议题的读写 (#830, 设计 docs/design/product/topic.md): 人与外接令牌共用, 权限由两边的入口先判
// writer (#2423): 谁在写, 验收结果与进已结只认验收路径; 人的门给 owner / member, 外接令牌给 agent
export type TopicWho = { by: string; name: string; writer?: TopicWriter };
const trackWho = (who: TopicWho) => ({ by: who.by, writer: who.writer ?? "agent" });
const SOURCE: SourceRef = { id: "system:topic", name: "议题", icon: "messages-square" };
const OPEN: readonly Topic["status"][] = ["open"];
const ERR_GONE = "议题不存在";
const ERR_DROPPED = "议题卡被插件丢弃, 没开成";
const ERR_CLOSED = "议题已结, 先改回进行中再结";
const ERR_EDIT = "改卡记录不存在";
const ERR_OTHER_ROOM = "议题不在这个群";

export const topicGone = () => new ApiFail(404, CODE_NOT_FOUND, ERR_GONE);
const isCard = (e: Envelope) => e.kind === "event" && !!e.data.topic;

/** 本群里的议题; 不在本群或不存在都当不存在。 */
export function topicIn(core: Core, room: string, id: number): Topic {
  const t = core.chats.topics.get(id);
  if (!t || t.room !== room) throw topicGone();
  return t;
}

/** 发进议题的消息: 议题要在同一个群, 否则 400。 */
export function topicForSend(core: Core, room: string, id: number): number {
  const t = core.chats.topics.get(id);
  if (!t || t.room !== room) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_OTHER_ROOM);
  return t.id;
}

function nameOf(core: Core, id: string): string {
  if (id.startsWith(CTX_MENTION_PREFIX)) return core.ctx.store.grant(id.slice(CTX_MENTION_PREFIX.length))?.name || id;
  const u = core.users.get(id);
  return (u && (u.display || u.name)) || id;
}

/** 参与者: 开议题的人在前, 其余按第一次出现 (首条 seq) 排, 最多 TOPIC_PEOPLE_MAX 个。 */
function peopleOf(core: Core, t: Topic, rows: TopicStatRow[], joined: readonly CtxGrant[]): Pick<Topic, "people" | "peopleMore"> {
  const firsts = new Map<string, TopicStatRow>();
  for (const r of [...rows].sort((a, b) => a.first - b.first)) if (!firsts.has(r.who)) firsts.set(r.who, r);
  const opener = firsts.get(t.by);
  firsts.delete(t.by);
  const person = (id: string, r?: TopicStatRow): TopicPerson => {
    const agent = r ? isBotSource({ type: r.type ?? undefined }) : id.startsWith(CTX_MENTION_PREFIX);
    return { id, name: r?.name || nameOf(core, id), ...(agent ? { agent } : {}) };
  };
  // 接在这个议题里的 Agent (#844) 还没发言也算参与者
  const members = joined.filter((g) => ctxScopeTopic(g.scope) === t.id).map((g) => ctxSourceId(g.id));
  const all = [person(t.by, opener), ...[...firsts].map(([id, r]) => person(id, r)), ...members.filter((id) => id !== t.by && !firsts.has(id)).map((id) => person(id))];
  return { people: all.slice(0, TOPIC_PEOPLE_MAX), ...(all.length > TOPIC_PEOPLE_MAX ? { peopleMore: all.length - TOPIC_PEOPLE_MAX } : {}) };
}

// 人读与外接令牌读都取写时累计的汇总 (#1418 #1450); mention 给了再按汇总标 mine
function statsOf(core: Core, list: Topic[], mention?: string): { id: number; row: TopicStatRow }[] {
  const room = list[0]?.room;
  const settled = new Set(list.filter((t) => !OPEN.includes(t.status)).map((t) => t.id)); // 不在进行中的议题待并冷读时并进汇总 (#21337)
  return core.chats.topics.stats(list.map((t) => t.id), mention, room !== undefined && list.every((t) => t.room === room) ? room : undefined, settled);
}

/** 补上读时现算的 count (发进来的 + 收进来的), last (最近一条消息或改卡) 与参与者; mention 给了 (外接令牌读) 再标 mine。 */
function withStats(core: Core, list: Topic[], mention?: string): Topic[] {
  const rows = new Map<number, TopicStatRow[]>();
  for (const { id, row } of statsOf(core, list, mention)) rows.set(id, [...(rows.get(id) ?? []), row]);
  const joined = core.ctx.store.live(Date.now()).filter((g) => g.joined && core.users.get(g.uid));
  return list.map((t) => {
    const rs = rows.get(t.id) ?? [];
    const own = rs.filter((r) => r.topic !== null);
    const count = own.reduce((n, r) => n + r.n, 0) + t.collected.length;
    const last = Math.max(t.last, ...own.map((r) => r.last));
    return { ...t, count, last, ...peopleOf(core, t, rs, joined), ...(mention && rs.some((r) => r.mine) ? { mine: true as const } : {}) };
  });
}
const fresh = (core: Core, t: Topic, mention?: string) => withStats(core, [t], mention)[0]!;

/** 锚点候选: 有起点从起点往后, 否则群流最近的; 撤回的不算。 */
async function candidates(core: Core, room: string, base?: number): Promise<TopicCandidate[]> {
  const evs = base ? await core.store.inChannel(room, base - 1, TOPIC_COLLECT_MAX) : await core.store.groupBefore(room, Number.MAX_SAFE_INTEGER, TOPIC_COLLECT_MAX);
  return evs.filter((e) => !e.deleted).map((e) => ({ seq: e.seq, ts: e.ts, ...(e.topic ? { topic: e.topic } : {}), ...(isCard(e) ? { card: true } : {}) }));
}

/** 切点 topic.anchor.collect: 默认起点与勾选; 切面给的也只收本群群流里的。 */
export async function anchorOf(core: Core, room: string, by: string, pick: Pick<TopicCreate, "anchor" | "quote" | "seqs">): Promise<TopicAnchor> {
  const msgs = await candidates(core, room, pick.anchor ?? pick.quote ?? pick.seqs?.[0]);
  const r = await collectAnchor(core, { room, by, msgs, ...pick });
  const ok = new Set(msgs.filter((m) => !m.topic && !m.card).map((m) => m.seq));
  return { anchor: r.anchor, seqs: [...new Set(r.seqs)].filter((s) => ok.has(s)).sort((a, b) => a - b).slice(-TOPIC_COLLECT_MAX) };
}

// 卡里的快照带上读时现算的参与者 (#864), 端上不用再按消息推 (推时会把卡这条系统消息算成一个人)
function cardData(core: Core, t: Topic): EventData {
  const { title, summary } = topicCardText(t);
  return { ...textToEventData(`${title}\n${summary}`), ...(t.id ? { topic: fresh(core, t) } : {}) };
}

/** 群流里的议题卡: 同一个去重键原地更新 (改卡与状态变化不新增消息); 第一次没有去重键, 落库拿到根 seq。 */
async function postCard(core: Core, t: Topic, id = "", fill = false): Promise<Envelope> {
  const data = cardData(core, t);
  const draft = { id, seq: 0, ts: Date.now(), kind: "event", source: SOURCE, channel: t.room, priority: defaultPriority("event", data), data, ...(t.id ? { dedupeKey: topicCardKey(t.id) } : {}) } as Envelope;
  return core.pipeline.ingest(draft, null, undefined, { fill });
}

/** 开议题: 先落议题卡拿根 seq 当 id, 再按锚点收群流消息 (原消息不动, 群流里折进卡), 卡带上议题原地更新一次。 */
export async function createTopic(core: Core, room: string, req: TopicCreate, who: TopicWho, now = Date.now()): Promise<TopicSaved> {
  const collected = req.anchor || req.quote || req.seqs ? (await anchorOf(core, room, who.by, req)).seqs : [];
  const draft: Topic = { id: 0, room, title: req.title, ...(req.tag ? { tag: req.tag } : {}), status: "open", card: { goal: req.goal ?? req.title, refs: [] }, links: req.links ?? [], by: who.by, at: now, last: now, count: 0, collected };
  const root = await postCard(core, draft);
  if (!root.seq) throw new ApiFail(409, CODE_CONFLICT, ERR_DROPPED);
  const t: Topic = { ...draft, id: root.seq };
  core.chats.topics.put(t);
  if (collected.length) core.chats.topics.collect(t.id);
  for (const seq of collected) core.chats.bindings.apply(room, seq, { kind: "collect", topic: t.id, at: now });
  core.ctx?.stream?.dirty("topics", { room });
  await postCard(core, t, root.id, true);
  return { topic: fresh(core, t) };
}

/** 切点 topic.list.order: 默认只取进行中的, hidden 是没列出的个数; hidden 传 false 时不数 (#2000: 定时对账只要进行中的, 不为 "已结 N 个" 每轮数一遍本群议题), 返回 0。 */
export async function listTopics(core: Core, room: string, viewer: string, all: boolean, mention?: string, hidden = true): Promise<TopicList> {
  await core.chats.topics.warm(room); // 冷实例先接上边缘存的这群议题读缓存 (#23965)
  const raw = withStats(core, core.chats.topics.list(room, all ? undefined : OPEN), mention);
  const { topics } = await orderTopics(core, { room, viewer, all, topics: raw });
  return { topics, hidden: all || !hidden ? 0 : core.chats.topics.countOther(room, OPEN) };
}

export async function topicPage(core: Core, t: Topic, before: number, limit: number, mention?: string): Promise<{ topic: Topic; messages: Envelope[]; tomb: boolean }> {
  await core.chats.topics.warm(t.room);
  const r = await topicRows(core, t, before, limit);
  return { topic: fresh(core, t, mention), messages: r.evs, tomb: r.tomb };
}

/**
 * 改了就存议题, 记改卡记录。群流里的卡留在原位 (#1622, 主人定: 改卡不再跳到群最底下): 卡的当前内容和议题同一条 UPDATE, 读时盖上 (不删插 ev),
 * 在线的端收同 id 同 seq 的实时帧原地换, 读副本作废那个群; 结议题 (move) 照旧换到结单那一刻的 seq。
 */
async function save(core: Core, was: Topic, r: { topic: Topic; edits: Omit<TopicEdit, "id">[] }, move = false): Promise<TopicSaved> {
  if (!r.edits.length) return { topic: fresh(core, r.topic), edits: [] };
  const t = r.topic;
  const card = move ? null : await core.store.byDedupe(`${SOURCE.id}|${topicCardKey(t.id)}`);
  const over = card ? { seq: card.seq, data: cardData(core, t) } : null;
  const edits = core.chats.topics.commit(t, was.status, r.edits, over);
  core.ctx?.stream?.dirty("topics", { room: t.room, topic: t.id });
  if (card && over) {
    core.store.cards.set(t.id, over, { id: card.id, grp: groupOf(card) ?? t.room }, await core.store.head());
    core.sockets.deliverEv({ ...card, data: over.data } as Envelope);
    core.ctx?.stream?.touched(t.room, card);
  } else {
    core.store.cards.forget(t.id);
    await postCard(core, t);
  }
  return { topic: fresh(core, t), edits };
}

/** 改卡: 结构化字段先过闸 (#2423), 改完算真进展才盖 lastProgressAt。 */
export async function patchTopic(core: Core, t: Topic, patch: TopicPatch, who: TopicWho, now = Date.now()): Promise<TopicSaved> {
  const source = await fillSources(core, patch.source);
  const r = topicApply(t, trackGate(core, t, source ? { ...patch, source } : patch, trackWho(who), now), who, now);
  return saveTracked(core, t, { ...r, topic: markProgress(core, t, r.topic, who.by, now) });
}

async function saveTracked(core: Core, t: Topic, r: { topic: Topic; edits: Omit<TopicEdit, "id">[] }, move = false): Promise<TopicSaved> {
  const saved = await save(core, t, r, move);
  await waitNotice(core, t, saved.topic);
  return saved;
}

/** 回退也过同一道闸: 回退一行 state 或验收结果, 等于重新写一次。 */
export async function revertEdit(core: Core, t: Topic, edit: number, who: TopicWho, now = Date.now()): Promise<TopicSaved> {
  const e = core.chats.topics.edit(t.id, edit);
  if (!e) throw new ApiFail(404, CODE_NOT_FOUND, ERR_EDIT);
  const r = topicRevert(t, e, who, now);
  trackGate(core, t, { [e.field]: valueAfter(r.topic, e.field) } as TopicPatch, trackWho(who), now);
  return saveTracked(core, t, { ...r, topic: markProgress(core, t, r.topic, who.by, now) });
}

const valueAfter = (t: Topic, f: string): unknown => (f in t ? (t as Record<string, unknown>)[f] : f === "acceptance" || f === "delivery" || f === "source" ? [] : null);

/** 结议题: 状态与结论进卡 (留痕), 结论消息作为新消息发回群流 (切点 topic.conclusion.card), 卡原地变成结论卡。 */
export async function closeTopic(core: Core, t: Topic, req: TopicClose, who: TopicWho, now = Date.now()): Promise<TopicSaved> {
  if (t.status !== "open") throw new ApiFail(409, CODE_CONFLICT, ERR_CLOSED);
  const applied = topicApply(t, { status: req.status, conclusion: req.conclusion }, who, now);
  const out = await conclusionCard(core, { topic: applied.topic, conclusion: req.conclusion, by: who.by });
  const refs = out.refs.filter((s) => s !== t.id);
  const data: EventData = { ...textToEventData([out.title, out.text, ...(refs.length ? [`引用 ${refs.map((s) => `#${s}`).join(" ")}`] : [])].join("\n")), topic: fresh(core, applied.topic) };
  const card = await core.store.byDedupe(`${SOURCE.id}|${topicCardKey(t.id)}`);
  const draft = { id: "", seq: 0, ts: now, kind: "event", source: SOURCE, channel: t.room, priority: defaultPriority("event", data), data, dedupeKey: topicEndKey(t.id), ...(card ? { reply: refOf(card) } : {}) } as Envelope;
  const end = await core.pipeline.ingest(draft, null);
  const saved = await saveTracked(core, t, { topic: { ...applied.topic, ...(end.seq ? { closedBy: end.seq } : {}) }, edits: applied.edits }, true);
  if (saved.topic.status !== "open") await topicSettled(core, { topic: saved.topic, status: saved.topic.status, by: who.by, now });
  return { ...saved, ...(end.seq ? { conclusion: end.seq } : {}) };
}

/** 触发包的前文 (切点 agent.context.compose): 触发在本群的议题里时带上议题卡, 群有生效仓库 (本群填的 > 映射继承的, #845) 时带上; 群写过共享上下文时另带戳 (#2172), 有作用域文件时带树指纹 (#2263)。 */
export async function packetContext(core: Core, grant: CtxGrant, ev: Envelope, room: string, count: number) {
  const t = ev.topic ? core.chats.topics.get(ev.topic) : null;
  const repo = effectiveRepoUrl(core, room);
  const c = await composeContext(core, { grant, room, seq: ev.seq, count, ...(t && t.room === room ? { topic: fresh(core, t) } : {}), ...(repo ? { repo } : {}) });
  return { ...c, ...stampPart(core, room), ...filesPart(core, room) };
}

/** 桥接回合在哪个议题 (#1490): 最近一次转发的那条 @ 所在的议题, 群流里为空。 */
export const turnTopic = async (core: Core, rows: readonly { seq: number; at: number }[]): Promise<{ topic?: number }> => {
  const id = (await core.store.bySeq(rows.reduce((a, r) => (r.at > a.at ? r : a)).seq))?.topic;
  return id ? { topic: id } : {};
};

/** 议题里的一条系统消息 (#881 审计: 结议题时 Agent 删除或回到群里), 以 "议题" 身份发进议题。 */
export async function topicNote(core: Core, t: Topic, text: string): Promise<void> {
  const data: EventData = textToEventData(text);
  const draft = { id: "", seq: 0, ts: Date.now(), kind: "event", source: SOURCE, channel: t.room, topic: t.id, priority: defaultPriority("event", data), data } as Envelope;
  await core.pipeline.ingest(draft, null);
}
