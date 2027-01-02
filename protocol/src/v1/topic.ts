import { API_V1 } from "./constants";
import type { Envelope, Parsed } from "./event";
import type { TopicChild, TopicGate } from "./topic-tree";
import { parseTrackPatch, renderTrack, TOPIC_TRACK_FIELDS, type TopicTrack, type TopicTrackField, type TopicTrackPatch, type TopicTrackValue } from "./topic-fields";

// 议题 (#829 #830, 设计 docs/design/product/topic.md 第 5 节): 群下面的一级线程; id 是议题根 seq (群流里议题卡第一次落库的 seq)
export const TOPIC_STATUSES = ["open", "done", "dropped"] as const;
export type TopicStatus = (typeof TOPIC_STATUSES)[number];
export const TOPIC_STATUS_TEXT: Record<TopicStatus, string> = { open: "进行中", done: "已结", dropped: "放弃" };
export const TOPIC_LINK_KINDS = ["issue", "pr", "req", "url"] as const;
export type TopicLinkKind = (typeof TOPIC_LINK_KINDS)[number];
export type TopicLink = { kind: TopicLinkKind; url: string; title?: string };
// now: 现在到哪一步; story: 简要来龙去脉; refs: 引用的群消息 seq
export type TopicCard = { goal: string; now?: string; story?: string; conclusion?: string; refs: number[] };
// by: 开议题的人 (账号 id 或 Agent 来源 id); at: 开的时间; last: 最近动静 (议题里最新一条消息或改卡); count: 议题里几条消息 (含收进来的)
// collected: 开议题时从群流收进来的消息 seq, 群流里折进议题卡, 不删; closedBy: 结论消息的 seq
// people: 参与者 (开议题的人, 收进来与发进来的消息的发送者), 按第一次出现排, 读时现算, 最多 TOPIC_PEOPLE_MAX 个, 其余计入 peopleMore
// mine: 只在外接令牌读时给, 议题里有消息 @ 了这个令牌
// 结构化字段 (#2423, TopicTrack): state owner acceptance delivery source lastProgressAt budget, 都可选, 老议题没有时两端显示 "未填"
export type TopicPerson = { id: string; name: string; agent?: boolean };
export type Topic = TopicTrack & {
  id: number;
  room: string;
  title: string;
  status: TopicStatus;
  card: TopicCard;
  links: TopicLink[];
  closedBy?: number;
  by: string;
  at: number;
  last: number;
  count: number;
  collected: number[];
  people?: TopicPerson[];
  peopleMore?: number;
  mine?: true;
  // 主分类 (#1838, 议题 #25914): 一个短词, 预设 新增 / 改进 / 修复 / 调研, 也可自己写; 没有时两端按标题前缀推断 (topic-ref.ts topicTagOf)
  tag?: string;
  // 议题是 "做到哪了" 的唯一真源 (#2426): 开发类待办与看板行并成子项, 评审件并成关卡; 旧端读不到就仍看卡上 "现在"
  children?: TopicChild[];
  gate?: TopicGate;
};
export const TOPIC_FIELDS = ["title", "tag", "goal", "now", "story", "conclusion", "refs", "links", "status", ...TOPIC_TRACK_FIELDS] as const;
export type TopicField = (typeof TOPIC_FIELDS)[number];
export type TopicValue = string | number[] | TopicLink[] | TopicTrackValue | null;
// 改卡留痕: 每次改一个字段一行, 可回退 (回退本身也是一行, reverted 指向被回退的那行)
export type TopicEdit = { id: number; topic: number; by: string; name: string; at: number; field: TopicField; before: TopicValue; after: TopicValue; reverted?: number };

export const TOPIC_TITLE_MAX = 200;
// 主分类最多几个字 (#1838)
export const TOPIC_TAG_MAX = 8;
export const TOPIC_TEXT_MAX = 4000;
// 关联 issue / PR / 链接 (#1558): 长议题会挂很多号, 20 不够; 200 项一份议题仍是一行, 列表与详情照读一行
export const TOPIC_LINKS_MAX = 200;
export const TOPIC_REFS_MAX = 100;
export const TOPIC_URL_MAX = 2000;
// 一次最多收进议题的群消息; 默认起点: 最近一个超过 5 分钟的时间分隔之后的第一条
export const TOPIC_COLLECT_MAX = 200;
export const TOPIC_GAP_MS = 5 * 60_000;
export const TOPIC_PEOPLE_MAX = 12;
export const TOPIC_PAGE_DEFAULT = 30;
export const TOPIC_PAGE_MAX = 200;
// 群流里议题卡与结论消息的去重键: topic:<id>, topic:<id>:end
export const TOPIC_KEY_PREFIX = "topic:";
export const TOPIC_END_SUFFIX = ":end";
export const topicCardKey = (id: number) => `${TOPIC_KEY_PREFIX}${id}`;
export const topicEndKey = (id: number) => `${TOPIC_KEY_PREFIX}${id}${TOPIC_END_SUFFIX}`;

// 人用 (账号登录), 路径第一段是群
export const PATH_CHAT_TOPICS = `${API_V1}/chats/{channel}/topics`;
export const PATH_CHAT_TOPIC = `${PATH_CHAT_TOPICS}/{id}`;
export const PATH_CHAT_TOPIC_CLOSE = `${PATH_CHAT_TOPIC}/close`;
export const PATH_CHAT_TOPIC_EDITS = `${PATH_CHAT_TOPIC}/edits`;
export const PATH_CHAT_TOPIC_REVERT = `${PATH_CHAT_TOPIC_EDITS}/{edit}/revert`;
export const PATH_CHAT_TOPIC_ANCHOR = `${API_V1}/chats/{channel}/topic-anchor`;
// 外接令牌用 (hxc_), 议题 id 全局唯一, 不带群
export const PATH_CTX_TOPICS = `${API_V1}/ctx/topics`;
export const PATH_CTX_TOPIC = `${PATH_CTX_TOPICS}/{id}`;
export const PATH_CTX_TOPIC_CLOSE = `${PATH_CTX_TOPIC}/close`;
export const PATH_CTX_TOPIC_EDITS = `${PATH_CTX_TOPIC}/edits`;
export const PATH_CTX_TOPIC_REVERT = `${PATH_CTX_TOPIC_EDITS}/{edit}/revert`;
export const PATH_CTX_TOPIC_ANCHOR = `${API_V1}/ctx/topic-anchor`;
export const TOPIC_Q = { room: "room", all: "all", before: "before", limit: "limit", quote: "quote" } as const;

// 请求: 新建 (人用时 room 取路径); anchor / quote / seqs 任一给了就从群流收消息 (切点 topic.anchor.collect)
export type TopicCreate = { room?: string; title: string; tag?: string; goal?: string; links?: TopicLink[]; anchor?: number; quote?: number; seqs?: number[] };
// 改卡: 给了哪些字段改哪些; now / story / conclusion 给 null 或空串是清掉; status 只能 open (重开) 或 dropped (放弃)
// 结构化字段 (#2423) 见 TopicTrackPatch: 数组整份替换, owner / budget 给 null 清掉, heartbeat 是负责人续租
export type TopicPatch = TopicTrackPatch & { title?: string; tag?: string | null; goal?: string; now?: string | null; story?: string | null; conclusion?: string | null; refs?: number[]; links?: TopicLink[]; status?: "open" | "dropped" };
export type TopicClose = { conclusion: string; status: "done" | "dropped" };
// 服务端内部的改动 (改卡, 结议题, 回退都经它): 比 TopicPatch 多了任意状态
export type TopicChange = Omit<TopicPatch, "status" | "heartbeat"> & { status?: TopicStatus };
// 回应
// unsorted: 人用群路径才带, 本群没挂议题的派活 (未归类视图, 只列不写议题), 见 converge.ts
export type TopicList = { topics: Topic[]; hidden: number; unsorted?: import("./converge").TopicUnsortedItem[] };
export type TopicSaved = { topic: Topic; edits?: TopicEdit[]; conclusion?: number };
export type TopicEdits = { edits: TopicEdit[] };
export type TopicAnchor = { anchor: number; seqs: number[] };
// 锚点候选: 群流里的消息 (升序); topic 是已在某议题里的, card 是议题卡或结论消息, 都不收
export type TopicCandidate = { seq: number; ts: number; topic?: number; card?: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const seqOk = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const textOk = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const URL_RE = /^https?:\/\/\S+$/;
const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });

export function parseTopicLink(v: unknown): Parsed<TopicLink> {
  if (!isObj(v) || !(TOPIC_LINK_KINDS as readonly unknown[]).includes(v.kind)) return fail("关联的 kind 只能是 issue / pr / req / url");
  if (typeof v.url !== "string" || v.url.length > TOPIC_URL_MAX || !URL_RE.test(v.url)) return fail("关联的 url 须是 http(s) 链接");
  if (v.title !== undefined && !(typeof v.title === "string" && v.title.length <= TOPIC_TITLE_MAX)) return fail("关联的 title 过长");
  return { ok: true, value: { kind: v.kind as TopicLinkKind, url: v.url, ...(typeof v.title === "string" && v.title ? { title: v.title } : {}) } };
}

function parseLinks(v: unknown): Parsed<TopicLink[]> {
  if (!Array.isArray(v) || v.length > TOPIC_LINKS_MAX) return fail(`links 须是最多 ${TOPIC_LINKS_MAX} 项的列表`);
  const out: TopicLink[] = [];
  for (const x of v) {
    const r = parseTopicLink(x);
    if (!r.ok) return r;
    if (!out.some((l) => l.url === r.value.url)) out.push(r.value);
  }
  return { ok: true, value: out };
}

function parseSeqs(v: unknown, max: number, name: string): Parsed<number[]> {
  if (!Array.isArray(v) || v.length > max || !v.every(seqOk)) return fail(`${name} 须是最多 ${max} 个 seq 的列表`);
  return { ok: true, value: [...new Set(v)].sort((a, b) => a - b) };
}

/** 新建议题的请求体; needRoom: 外接令牌要在正文里写 room。 */
export function parseTopicCreate(raw: unknown, needRoom = false): Parsed<TopicCreate> {
  if (!isObj(raw)) return fail("请求体须是对象");
  const out: TopicCreate = { title: "" };
  if (needRoom) {
    if (typeof raw.room !== "string" || !raw.room) return fail("room 必填");
    out.room = raw.room;
  }
  if (!textOk(raw.title, TOPIC_TITLE_MAX)) return fail(`title 必填, 最多 ${TOPIC_TITLE_MAX} 字`);
  out.title = raw.title.trim();
  if (raw.tag !== undefined && raw.tag !== null) {
    const t = parseTag(raw.tag);
    if (!t.ok) return t;
    if (t.value) out.tag = t.value;
  }
  if (raw.goal !== undefined) {
    if (!(typeof raw.goal === "string" && raw.goal.length <= TOPIC_TEXT_MAX)) return fail(`goal 最多 ${TOPIC_TEXT_MAX} 字`);
    if (raw.goal.trim()) out.goal = raw.goal.trim();
  }
  if (raw.links !== undefined) {
    const l = parseLinks(raw.links);
    if (!l.ok) return l;
    out.links = l.value;
  }
  for (const k of ["anchor", "quote"] as const) {
    if (raw[k] === undefined) continue;
    if (!seqOk(raw[k])) return fail(`${k} 须是 seq`);
    out[k] = raw[k] as number;
  }
  if (raw.seqs !== undefined) {
    const s = parseSeqs(raw.seqs, TOPIC_COLLECT_MAX, "seqs");
    if (!s.ok) return s;
    out.seqs = s.value;
  }
  return { ok: true, value: out };
}

const CLEARABLE = ["now", "story", "conclusion"] as const;

/** 主分类 (#1838): 字符串, 去掉首尾空白后最多 TOPIC_TAG_MAX 个字; 空串是去掉 (回到按标题推断)。 */
function parseTag(v: unknown): Parsed<string> {
  if (typeof v !== "string") return fail("tag 须是字符串");
  const t = v.trim();
  if ([...t].length > TOPIC_TAG_MAX) return fail(`tag 最多 ${TOPIC_TAG_MAX} 个字`);
  return { ok: true, value: t };
}

/** 改卡请求体: 至少改一项。 */
export function parseTopicPatch(raw: unknown): Parsed<TopicPatch> {
  if (!isObj(raw)) return fail("请求体须是对象");
  const out: TopicPatch = {};
  if (raw.title !== undefined) {
    if (!textOk(raw.title, TOPIC_TITLE_MAX)) return fail(`title 不能为空, 最多 ${TOPIC_TITLE_MAX} 字`);
    out.title = raw.title.trim();
  }
  if (raw.tag !== undefined) {
    if (raw.tag === null) out.tag = null;
    else {
      const t = parseTag(raw.tag);
      if (!t.ok) return t;
      out.tag = t.value || null;
    }
  }
  if (raw.goal !== undefined) {
    if (!textOk(raw.goal, TOPIC_TEXT_MAX)) return fail(`goal 不能为空, 最多 ${TOPIC_TEXT_MAX} 字`);
    out.goal = raw.goal.trim();
  }
  for (const k of CLEARABLE) {
    const v = raw[k];
    if (v === undefined) continue;
    if (v !== null && !(typeof v === "string" && v.length <= TOPIC_TEXT_MAX)) return fail(`${k} 最多 ${TOPIC_TEXT_MAX} 字`);
    out[k] = v === null || !v.trim() ? null : v.trim();
  }
  if (raw.refs !== undefined) {
    const s = parseSeqs(raw.refs, TOPIC_REFS_MAX, "refs");
    if (!s.ok) return s;
    out.refs = s.value;
  }
  if (raw.links !== undefined) {
    const l = parseLinks(raw.links);
    if (!l.ok) return l;
    out.links = l.value;
  }
  if (raw.status !== undefined) {
    if (raw.status !== "open" && raw.status !== "dropped") return fail("status 只能改成 open 或 dropped, 结议题用 close");
    out.status = raw.status;
  }
  const track = parseTrackPatch(raw);
  if (!track.ok) return track;
  Object.assign(out, track.value);
  if (!Object.keys(out).length) return fail("没有要改的字段");
  return { ok: true, value: out };
}

export function parseTopicClose(raw: unknown): Parsed<TopicClose> {
  if (!isObj(raw) || !textOk(raw.conclusion, TOPIC_TEXT_MAX)) return fail(`conclusion 必填, 最多 ${TOPIC_TEXT_MAX} 字`);
  if (raw.status !== undefined && raw.status !== "done" && raw.status !== "dropped") return fail("status 只能是 done 或 dropped");
  return { ok: true, value: { conclusion: raw.conclusion.trim(), status: raw.status === "dropped" ? "dropped" : "done" } };
}

/** 群关联的 Git 项目 (群资料 repo): null 或空串是去掉。 */
export function parseRepo(v: unknown): Parsed<string> {
  if (v === null || v === "") return { ok: true, value: "" };
  if (typeof v !== "string" || v.length > TOPIC_URL_MAX || !URL_RE.test(v)) return fail("repo 须是 http(s) 链接");
  return { ok: true, value: v };
}

const isTrack = (f: TopicField): f is TopicTrackField => (TOPIC_TRACK_FIELDS as readonly string[]).includes(f);

const valueOf = (t: Topic, f: TopicField): TopicValue => {
  if (f === "title" || f === "status") return t[f];
  if (isTrack(f)) return t[f] ?? null;
  if (f === "tag") return t.tag ?? null;
  if (f === "links") return t.links;
  return t.card[f] ?? null;
};

function withValue(t: Topic, f: TopicField, v: TopicValue): Topic {
  if (f === "title") return { ...t, title: v as string };
  if (f === "status") return { ...t, status: v as TopicStatus };
  if (isTrack(f)) {
    const { [f]: _old, ...rest } = t;
    return v === null || (Array.isArray(v) && !v.length) ? rest : { ...rest, [f]: v };
  }
  if (f === "tag") {
    const { tag: _old, ...rest } = t;
    return v ? { ...rest, tag: v as string } : rest;
  }
  if (f === "links") return { ...t, links: (v as TopicLink[] | null) ?? [] };
  if (f === "refs") return { ...t, card: { ...t.card, refs: (v as number[] | null) ?? [] } };
  const card = { ...t.card };
  if (v === null || v === "") delete card[f as "now"];
  else card[f as "goal"] = v as string;
  return { ...t, card };
}

const same = (a: TopicValue, b: TopicValue) => JSON.stringify(a) === JSON.stringify(b);
const urls = (v: TopicValue) => new Set(((v as TopicLink[] | null) ?? []).map((l) => l.url));
const minus = (a: TopicValue, b: TopicValue) => ((a as TopicLink[] | null) ?? []).filter((l) => !urls(b).has(l.url));

/** 关联的改卡记录只记增删项 (#1558): before 是去掉的, after 是新增的, 免得每挂一个号存整份前后列表。 */
const linkDiff = (before: TopicValue, after: TopicValue): { before: TopicLink[]; after: TopicLink[] } => ({ before: minus(before, after), after: minus(after, before) });

/** 回退关联: 去掉那行新增的, 补回那行去掉的 (整份记法的旧记录在没再改过时结果相同)。 */
function unlink(cur: TopicLink[], e: TopicEdit): TopicLink[] {
  const d = linkDiff(e.before, e.after);
  return [...minus(cur, d.after), ...minus(d.before, cur)];
}

/** 改卡: 只留真变了的字段, 每个一行改卡记录 (id 由存储填)。 */
export function topicApply(t: Topic, patch: TopicChange, who: { by: string; name: string }, at: number, reverted?: number): { topic: Topic; edits: Omit<TopicEdit, "id">[] } {
  let next = t;
  const edits: Omit<TopicEdit, "id">[] = [];
  for (const f of TOPIC_FIELDS) {
    if (!(f in patch)) continue;
    const after = (patch as Record<string, TopicValue | undefined>)[f] ?? null;
    const before = valueOf(next, f);
    if (same(before, after)) continue;
    next = withValue(next, f, after);
    const rec = f === "links" ? linkDiff(before, after) : { before, after };
    edits.push({ topic: t.id, by: who.by, name: who.name, at, field: f, ...rec, ...(reverted ? { reverted } : {}) });
  }
  return { topic: edits.length ? { ...next, last: Math.max(next.last, at) } : next, edits };
}

/** 回退一行改卡记录: 把那个字段改回 before, 记一行新的 (reverted 指向它)。 */
export const topicRevert = (t: Topic, e: TopicEdit, who: { by: string; name: string }, at: number) =>
  topicApply(t, { [e.field]: e.field === "links" ? unlink(t.links, e) : e.before } as TopicChange, who, at, e.id);

/** 切点 topic.list.order 的 core: 进行中在前, 按最近动静从新到旧; 默认不含已结与放弃 (all 才列)。 */
export function topicOrder(list: readonly Topic[], all = false): Topic[] {
  const rank = (t: Topic) => (t.status === "open" ? 0 : 1);
  return list.filter((t) => all || t.status === "open").sort((a, b) => rank(a) - rank(b) || b.last - a.last || b.id - a.id);
}

/** 切点 topic.anchor.collect 的 core: 起点是 anchor, 其次引用的那条, 都没有取最近一个超过 5 分钟的时间分隔之后的第一条; 默认收起点之后全部, 给了 seqs 只收勾选的。 */
export function topicAnchor(msgs: readonly TopicCandidate[], pick: { anchor?: number; quote?: number; seqs?: number[] } = {}): TopicAnchor {
  const pool = msgs.filter((m) => !m.topic && !m.card);
  if (!pool.length) return { anchor: 0, seqs: [] };
  const has = (s?: number) => s !== undefined && pool.some((m) => m.seq === s);
  let anchor = has(pick.anchor) ? pick.anchor! : has(pick.quote) ? pick.quote! : pool[0]!.seq;
  if (!has(pick.anchor) && !has(pick.quote)) {
    for (let i = pool.length - 1; i > 0; i--) {
      if (pool[i]!.ts - pool[i - 1]!.ts < TOPIC_GAP_MS) continue;
      anchor = pool[i]!.seq;
      break;
    }
  }
  const after = pool.filter((m) => m.seq >= anchor).map((m) => m.seq);
  const seqs = pick.seqs ? after.filter((s) => pick.seqs!.includes(s)) : after;
  return { anchor, seqs: seqs.slice(-TOPIC_COLLECT_MAX) };
}

/** 切点 topic.conclusion.card 的 core: 群流里的结论消息, refs 指回议题根与卡里引用的消息。 */
export function topicConclusion(t: Topic, conclusion: string): { title: string; text: string; refs: number[] } {
  const head = t.status === "dropped" ? "议题放弃" : "议题已结";
  return { title: `${head}: ${t.title}`, text: conclusion, refs: [...new Set([t.id, ...t.card.refs])] };
}

/** 群流里议题卡的标题与摘要 (不认议题卡的旧端只看到这两行)。 */
export function topicCardText(t: Topic): { title: string; summary: string } {
  const summary = t.status === "open" ? (t.card.now ?? t.card.goal) : (t.card.conclusion ?? t.card.goal);
  return { title: `议题 [${TOPIC_STATUS_TEXT[t.status]}]: ${t.title}`, summary };
}

/** 议题卡的纯文本 (触发包头部, ctx 文本格式): 标题, 状态, 目标, 现在, 来龙去脉, 结论, 关联。 */
export function renderTopicCard(t: Topic): string {
  const lines = [`## 议题 #${t.id} [${TOPIC_STATUS_TEXT[t.status]}]${t.tag ? ` [${t.tag}]` : ""} ${t.title}`, `目标: ${t.card.goal}`];
  if (t.card.now) lines.push(`现在: ${t.card.now}`);
  lines.push(...renderTrack(t));
  if (t.card.story) lines.push(`来龙去脉: ${t.card.story}`);
  if (t.card.conclusion) lines.push(`结论: ${t.card.conclusion}`);
  if (t.card.refs.length) lines.push(`引用: ${t.card.refs.map((s) => `#${s}`).join(" ")}`);
  for (const l of t.links) lines.push(`关联 ${l.kind}: ${l.url}${l.title ? ` ${l.title}` : ""}`);
  return lines.join("\n");
}

/** 群流里带议题的消息是哪种: card 是议题卡 (原地更新), end 是结议题时发回群流的结论消息; 别的为 null。 */
export function topicMsgKind(ev: Envelope): "card" | "end" | null {
  const t = ev.kind === "event" ? ev.data.topic : undefined;
  if (!t) return null;
  return ev.dedupeKey === topicEndKey(t.id) ? "end" : "card";
}

/** 列表一行: "#id [状态] 标题  N 条  最近 ISO 时间"。 */
export const topicLine = (t: Topic): string => `#${t.id} [${TOPIC_STATUS_TEXT[t.status]}] ${t.title}  ${t.count} 条  最近 ${new Date(t.last).toISOString()}`;

/** 桥接转发的议题行 (#875): 只是事实, 不带卡与用法; 议题怎么用在初始化提示 agent-init 里说。 */
export const topicForwardLine = (id: number, title?: string): string => `(这句话在议题 #${id}${title ? `「${title}」` : ""}里)`;

/** 外接令牌对议题的写操作 (#862, 切点 agent.topic.write)。 */
export type TopicWriteOp = "create" | "anchor" | "patch" | "close" | "revert";

/** 切点 agent.topic.write 的 core (#862): 有 send 都放行; 只读令牌只能改 @ 过它的议题 (mine) 的卡, 不改状态 (status 与 state)。 */
export const ctxTopicWriteCore = (x: { perms: readonly string[]; op: TopicWriteOp; patch?: TopicPatch; mine: boolean }): boolean =>
  x.perms.includes("send") || (x.op === "patch" && x.mine && x.patch?.status === undefined && x.patch?.state === undefined);

/** 结议题时议题里接入的 Agent 怎么办 (#881): revoke 一起删除; room 回到群里 (同一令牌, 范围放宽到群, 下一次群里 @ 时新开对话初始化)。 */
export type TopicAgentRelease = "revoke" | "room";
export const TOPIC_AGENT_RELEASES: readonly TopicAgentRelease[] = ["revoke", "room"];
export const PATH_CTX_GRANT_RELEASE = `${API_V1}/ctx-grants/{id}/release`;
export type CtxGrantRelease = { action: TopicAgentRelease };
export type CtxGrantReleased = { action: TopicAgentRelease; revoked?: boolean };
/** 切点 agent.topic.release 的 core (#881): 只有接入人与群主 (放宽读权限与删除都是权限变更)。 */
export const topicReleaseCore = (x: { issuer: boolean; owner: boolean }): boolean => x.issuer || x.owner;
/** 回到群里的 Agent 新开上游对话时的场景一行 (#881): 只是事实, 跟着群里 @ 它的那条一起送。 */
export const topicReleasedScene = (room: string, roomId: string, topic: number): string => `(你现在接在群「${room}」(群 id ${roomId}) 里, 之前所在的议题 #${topic} 已结束; 群里 @ 你时接活)`;
