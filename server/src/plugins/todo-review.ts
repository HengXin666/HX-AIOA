import { MAX_TODO_TITLE, MENTION_AGENT_PREFIX, REVIEW_CALL_LABEL, REVIEW_MOVES, REVIEW_STATE_LABEL, SOURCE_TYPE_USER, TODO_BOARD_PAGE, TODO_PLUGIN, USER_SOURCE_PREFIX, reviewArtOf, reviewHit, reviewMissing, reviewNew, reviewPatch, reviewStep, type Envelope, type ReviewArt, type ReviewCall, type ReviewPatch, type ReviewQuote, type TodoItem, type TodoReview } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { isBotSource, senderUid } from "../bots";
import { CODE_BAD_REQUEST } from "../constants";
import type { Core } from "../core";
import type { GrantPoints } from "../ctx/grant-points";
import { eventText } from "../event-text";
import { ApiFail } from "../http";
import { groupOf } from "../store";
import { syncTodos } from "./api-todos";
import type { TodoSvc } from "./todo-svc";
import { followTopic } from "./todo-topic";
import { reviewToGate } from "../converge/write";

// 评审件 (#2025): 登记, 完整性门禁, 流转各过一个具名切点 (协议 aop-points-review.ts), 这里是它们的 core: 与接线;
// 数据是待办行上的 review 字段 (TodoStore.setReview), 队列与详情由待办插件界面出 (协议 todo-review-view.ts)
type In<P extends keyof GrantPoints> = GrantPoints[P]["in"];
type Out<P extends keyof GrantPoints> = GrantPoints[P]["out"];
export type ReviewMove = Exclude<ReviewCall, "register">;
export type ReviewInput = ReviewPatch & { why?: string; diff?: string };
const ID_PREFIX = "rv-";
const NOTICE_KEY = "review";
const MAIN_NAME = "主人";
const MAX_TITLE = 60;
const bad = (t: string) => new ApiFail(400, CODE_BAD_REQUEST, t);

/** review.register.match 的 core:review-keywords: 只认主人本人, 关键词表里的词, 等级按话里的 L 几, 负责人取 @ 的第一个 Agent。 */
export const matchCore = async (x: In<"review.register.match">): Promise<Out<"review.register.match">> => {
  const h = x.main ? reviewHit(x.text) : null;
  if (!h) return { hit: false };
  return { hit: true, kw: h.kw, lv: h.lv, ...(x.mentions[0] ? { owner: x.mentions[0] } : {}), ...(h.issue ? { issue: h.issue } : {}) };
};
/** review.gate.check 的 core:review-complete。 */
export const gateCore = async (x: In<"review.gate.check">): Promise<Out<"review.gate.check">> => ({ missing: reviewMissing(x.review) });
/** review.transition 的 core:review-machine。 */
export const stepCore = async (x: In<"review.transition">): Promise<Out<"review.transition">> => {
  const out = reviewStep(x);
  return typeof out === "string" ? { deny: out } : { review: out };
};

const nameOf = (core: Core, uid: string) => {
  const u = core.users.get(uid);
  return u ? u.display || u.name : MAIN_NAME;
};
/** 话里 @ 的 Agent 名字 (按 mentions 顺序); 账号与 @全体 不算负责人。 */
function agentNames(core: Core, ev: Envelope): string[] {
  const agents = ev.channel ? (core.chats.chat(ev.channel)?.agents ?? []) : [];
  return (ev.mentions ?? []).flatMap((m) => (m.startsWith(MENTION_AGENT_PREFIX) ? (agents.find((a) => a.keyId === m.slice(MENTION_AGENT_PREFIX.length))?.name ?? []) : []));
}

/** 主人本人在群里说的 (账号发的人话, 不是机器人, 不是测试群里令牌代说的)。 */
function mainSaid(core: Core, ev: Envelope, room: string): boolean {
  return ev.source.type === SOURCE_TYPE_USER && !isBotSource(ev.source) && senderUid(core, ev) === core.users.ownerId() && !core.e2e?.get(room);
}

const titleOf = (text: string) => {
  const line = text.split("\n").map((s) => s.trim()).find(Boolean) ?? "评审件";
  return (line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line).slice(0, MAX_TODO_TITLE);
};
const sameIssue = (t: TodoItem, issue?: number) => !!issue && !!t.review && t.review.st !== "approved" && (t.issue === issue || !!t.link?.includes(`/${issue}`) || t.title.includes(`#${issue}`));

/** 落库的一条消息 (core.message): 只有主人账号发的才读正文, 别的不碰库。 */
export async function reviewOnMessage(svc: TodoSvc, p: { id?: string; kind?: string; channel?: string; source?: string }): Promise<void> {
  const core = svc.ctx?.core();
  if (!core || p.kind !== "event" || !p.channel || !p.id || p.source !== USER_SOURCE_PREFIX + core.users.ownerId()) return;
  const ev = await core.store.get(p.id);
  const room = ev ? groupOf(ev) : null;
  if (!ev || ev.deleted || !room) return;
  const text = eventText(ev);
  const main = mainSaid(core, ev, room);
  const owner = core.users.ownerId();
  const m = await aop.run(core, "review.register.match", { room, seq: ev.seq, uid: owner, main, text, mentions: agentNames(core, ev) }, matchCore);
  if (!m.hit) return;
  await register(svc, core, { room, seq: ev.seq, text: text.slice(0, 500), at: ev.ts }, m, owner, ev.topic);
}

/** 登记一件: 同 issue 已有没点头的就追加原话; 否则新建一行待办 (原话 seq 当 src) 再写 review。 */
async function register(svc: TodoSvc, core: Core, q: ReviewQuote, m: Out<"review.register.match">, owner: string, topic?: number): Promise<TodoItem | null> {
  const by = nameOf(core, owner);
  const same = svc.todos.all(owner).find(({ item }) => sameIssue(item, m.issue));
  if (same) return (await move(svc, core, owner, same.grp, same.item, "quote", {}, by, true, q.at, q)).item;
  const id = `${ID_PREFIX}${q.seq}`;
  if (svc.todos.get(q.room, id, owner)) return null;
  const made = svc.todos.upsert(q.room, [{ id, title: titleOf(q.text), src: q.seq, ...(m.owner ? { who: m.owner } : {}), ...(topic ? { topic } : {}) }], q.at, owner);
  if (typeof made === "string") return (console.warn("评审件没登记上:", made), null);
  const item = save(svc, core, owner, q.room, id, reviewNew(q, m.lv ?? 2, by, m.owner), q.at);
  reviewToGate(core, item, by, false, q.at); // 挂了议题的评审件记成议题关卡 (#2426)
  return item;
}

function save(svc: TodoSvc, core: Core, acct: string, grp: string, id: string, rv: TodoReview, now: number): TodoItem {
  const out = svc.todos.setReview(grp, id, rv, { who: rv.owner ?? null, ...(rv.link ? { link: rv.link } : {}) }, acct, now);
  if (typeof out === "string") throw bad(`评审件没写进去: ${out}`);
  if (out.rev) syncTodos(core, grp, out.rev, acct);
  return out.item;
}

/** 主人的 "需要我": 待评审时提一条, 定了 (点头, 驳回, 撤下) 撤掉; 读过不算评审, 队列与重点卡照样留着。 */
async function notice(svc: TodoSvc, acct: string, grp: string, t: TodoItem): Promise<void> {
  const ctx = svc.ctx;
  const rv = t.review;
  if (!ctx || !rv) return;
  const key = `${NOTICE_KEY}:${grp}:${t.id}`;
  if (rv.st !== "pending") return void (await ctx.unnotify(acct, key).catch(() => false));
  const text = `${rv.owner ?? "负责人"} 交了第 ${rv.ver} 版 (L${rv.lv}, ${rv.art.length} 张图), 等你点头或驳回`;
  await ctx.notify(acct, { level: "need_me", title: `待我评审: ${t.title}`, text, key, open: { to: "plugin", plugin: TODO_PLUGIN, path: [TODO_BOARD_PAGE] } }).catch((e: unknown) => console.warn("评审件提醒没发出:", e));
}

/** 走一步: 交上来的内容先合进去, 要门禁的过 review.gate.check, 再过 review.transition; 重提留上一版。 */
export async function move(svc: TodoSvc, core: Core, acct: string, grp: string, t: TodoItem, call: ReviewMove, inp: ReviewInput, by: string, main: boolean, now = Date.now(), quote?: ReviewQuote): Promise<{ item: TodoItem; toast: string }> {
  const cur = t.review;
  if (!cur) throw bad("这条待办不是评审件");
  const m = REVIEW_MOVES[call];
  const { why, diff, ...patch } = inp;
  const merged = m.gate || call === "assign" ? reviewPatch(cur, patch) : cur;
  if (typeof merged === "string") throw bad(merged);
  const missing = m.gate ? (await aop.run(core, "review.gate.check", { uid: acct, title: t.title, review: merged }, gateCore)).missing : [];
  const out = await aop.run(core, "review.transition", { uid: acct, by, main, now, call, review: merged, missing, ...(why ? { why } : {}), ...(diff ? { diff } : {}), ...(quote ? { quote } : {}) }, stepCore);
  if (!out.review) throw bad(out.deny ?? "这一步走不了");
  const next: TodoReview = call === "resubmit" ? { ...out.review, prev: { ver: cur.ver, art: cur.art, ...(cur.link ? { link: cur.link } : {}) } } : out.review;
  const item = save(svc, core, acct, grp, t.id, next, now);
  await notice(svc, acct, grp, item);
  reviewToGate(core, item, by, main, now); // 议题关卡跟着走 (#2426 topic.gate.set)
  // 点头 (#2149): 同议题的待办与看板行跟着动 (切点 todo.topic.follow)
  if (call === "approve" && item.topic) {
    const tp = core.chats.topics.get(item.topic);
    await followTopic(core, svc, { id: item.topic, room: tp?.room ?? grp, title: tp?.title ?? "" }, "approved", by, now).catch((e: unknown) => console.warn("待办跟着点头失败:", e));
  }
  const to = REVIEW_STATE_LABEL[next.st];
  const toast = call === "reject" ? `已驳回, 退回 ${next.owner ?? "负责人"}` : `${REVIEW_CALL_LABEL[call]}: 现在是${to}`;
  return { item, toast };
}

/** 交上来的表单或动作入参 -> 内容: 图一行一张 (url|实截 或 url|示意), 选项一行一条。 */
export function reviewInputOf(a: Record<string, unknown>): ReviewInput | string {
  const out: ReviewInput = {};
  const lines = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? v.split("\n") : []).map((s) => (typeof s === "string" ? s.trim() : s)).filter(Boolean);
  if (a.art !== undefined) {
    const arts = lines(a.art).map(reviewArtOf);
    if (arts.some((x) => !x)) return "图要是 http(s) 链接, 末尾写 |实截 或 |示意";
    out.art = arts as ReviewArt[];
  }
  if (a.opts !== undefined) out.opts = lines(a.opts).map(String);
  for (const k of ["link", "owner", "why", "diff"] as const) if (typeof a[k] === "string") out[k] = (a[k] as string).trim();
  return out;
}

/** 主人本人看的界面里点的才算主人点头; Agent 走动作接口, main 恒为假。 */
export const reviewIsMain = (core: Core, uid: string) => uid === core.users.ownerId();
