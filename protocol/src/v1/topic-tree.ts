import type { Parsed } from "./event";
import { BOARD_STATES, boardLocalId } from "./todo-board";
import type { TodoItem, TodoState } from "./plugin";
import type { ReviewState, TodoReview } from "./todo-review";

// 议题是 "做到哪了" 的唯一真源 (#2426 L7): 开发类待办与看板行并成议题子项 children[], 评审件并成议题关卡 gate
// 子项状态沿用看板能写的四态 (待进行 / 挂起 / 进行中 / 已完成), 放弃只归主人, 与看板同口径
export const TOPIC_CHILD_STATES = BOARD_STATES;
export type TopicChildState = TodoState;
export const TOPIC_CHILDREN_MAX = 200;
export const TOPIC_CHILD_ID_MAX = 48;
export const TOPIC_CHILD_TITLE_MAX = 200;
// who: 谁在做 (Agent 名或账号名); issue: 关联的 GitHub issue 号; after: 要等哪几个子项做完 (同一议题里的子项 id)
export type TopicChild = { id: string; title: string; state: TopicChildState; after?: string[]; who?: string; issue?: number };

// 关卡: 现在只有评审一种; pending 待评审, approved 点头, changes 要改; by 与 at 是点头或要改的人与时间
export const TOPIC_GATE_KINDS = ["review"] as const;
export type TopicGateKind = (typeof TOPIC_GATE_KINDS)[number];
export const TOPIC_GATE_STATES = ["pending", "approved", "changes"] as const;
export type TopicGateState = (typeof TOPIC_GATE_STATES)[number];
export const TOPIC_GATE_TEXT: Record<TopicGateState, string> = { pending: "待评审", approved: "已点头", changes: "要改" };
export type TopicGate = { kind: TopicGateKind; state: TopicGateState; by?: string; at?: number };
export type TopicGateSet = { state: TopicGateState };

// 没有议题的派活与匹配不上的看板行都落进这个议题, 不丢 (#2426 方案 "回合必须挂议题")
export const TOPIC_UNSORTED_TITLE = "未归类";

const ID_RE = new RegExp(`^[\\w.-]{1,${TOPIC_CHILD_ID_MAX}}$`);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });

/** 一条子项: id 与标题必填, 状态默认待进行; after 只收合法 id 且去掉自己。 */
export function parseTopicChild(raw: unknown): Parsed<TopicChild> {
  if (!isObj(raw)) return fail("子项须是对象");
  if (typeof raw.id !== "string" || !ID_RE.test(raw.id)) return fail(`子项 id 只能是字母数字 _ . -, 1 到 ${TOPIC_CHILD_ID_MAX} 字`);
  if (typeof raw.title !== "string" || !raw.title.trim() || raw.title.length > TOPIC_CHILD_TITLE_MAX) return fail(`子项标题必填, 最多 ${TOPIC_CHILD_TITLE_MAX} 字`);
  const state = raw.state ?? "open";
  if (!TOPIC_CHILD_STATES.includes(state as TodoState)) return fail(`子项 state 只能是 ${TOPIC_CHILD_STATES.join("/")}`);
  const out: TopicChild = { id: raw.id, title: raw.title.trim(), state: state as TodoState };
  if (raw.after !== undefined) {
    if (!Array.isArray(raw.after) || !raw.after.every((a) => typeof a === "string" && ID_RE.test(a))) return fail("after 须是子项 id 列表");
    const after = [...new Set(raw.after as string[])].filter((a) => a !== raw.id);
    if (after.length) out.after = after;
  }
  if (raw.who !== undefined && raw.who !== null) {
    if (typeof raw.who !== "string" || raw.who.length > TOPIC_CHILD_TITLE_MAX) return fail("who 须是名字");
    if (raw.who.trim()) out.who = raw.who.trim();
  }
  if (raw.issue !== undefined && raw.issue !== null) {
    if (!Number.isSafeInteger(raw.issue) || (raw.issue as number) <= 0) return fail("issue 须是正整数");
    out.issue = raw.issue as number;
  }
  return { ok: true, value: out };
}

/** 切点 topic.child.write 的 core: 按 id 合并进现有子项 (同 id 整条替换), after 只许指向本议题已有或这批里的子项, 不许成环。 */
export function topicChildWriteCore(x: { children: readonly TopicChild[]; inputs: readonly TopicChild[] }): { children: TopicChild[]; deny?: string } {
  const byId = new Map(x.children.map((c) => [c.id, c] as const));
  for (const c of x.inputs) byId.set(c.id, c);
  if (byId.size > TOPIC_CHILDREN_MAX) return { children: [...x.children], deny: `一个议题最多 ${TOPIC_CHILDREN_MAX} 个子项` };
  for (const c of x.inputs) {
    const lost = (c.after ?? []).find((a) => !byId.has(a));
    if (lost) return { children: [...x.children], deny: `子项 ${c.id} 的 after 指向不存在的 ${lost}` };
  }
  const loop = childLoop(byId);
  if (loop) return { children: [...x.children], deny: `子项依赖成环: ${loop.join(" → ")}` };
  return { children: [...byId.values()] };
}

function childLoop(byId: ReadonlyMap<string, TopicChild>): string[] | null {
  const mark = new Map<string, 1 | 2>();
  const walk = (id: string, path: string[]): string[] | null => {
    if (mark.get(id) === 2) return null;
    if (mark.get(id) === 1) return [...path.slice(path.indexOf(id)), id];
    mark.set(id, 1);
    for (const a of byId.get(id)?.after ?? []) {
      const hit = walk(a, [...path, id]);
      if (hit) return hit;
    }
    mark.set(id, 2);
    return null;
  };
  for (const id of byId.keys()) {
    const hit = walk(id, []);
    if (hit) return hit;
  }
  return null;
}

/** 切点 topic.gate.set 的 core: 只有主人本人能点头或要改, 只有 pending 能走到 approved / changes, 要改之后可重新提交回 pending。 */
export function topicGateSetCore(x: { gate?: TopicGate; next: TopicGateState; main: boolean; by: string; now: number }): { gate?: TopicGate; deny?: string } {
  const cur = x.gate?.state;
  if (x.next === "pending") {
    if (cur === "approved") return { gate: x.gate, deny: "已点头的关卡不能退回待评审" };
    return { gate: { kind: "review", state: "pending" } };
  }
  if (!x.main) return { gate: x.gate, deny: "点头与要改只归主人本人" };
  if (cur !== "pending") return { gate: x.gate, deny: `关卡现在是 ${cur ? TOPIC_GATE_TEXT[cur] : "没有"}, 只有待评审能${x.next === "approved" ? "点头" : "要改"}` };
  return { gate: { kind: "review", state: x.next, by: x.by, at: x.now } };
}

const GATE_OF_REVIEW: Record<ReviewState, TopicGateState> = { draft: "pending", pending: "pending", approved: "approved", rejected: "changes" };

/** 评审件 (待办插件 rv-* 行) 回填成关卡: 保留点头 / 驳回的人与时间 (#2426 迁移风险第 4 条)。 */
export function gateOfReview(r: Pick<TodoReview, "st" | "log">): TopicGate {
  const state = GATE_OF_REVIEW[r.st];
  const last = [...r.log].reverse().find((l) => l.to === r.st);
  return { kind: "review", state, ...(state !== "pending" && last ? { by: last.by, at: last.at } : {}) };
}

/** 看板行回填成议题子项: 活 id 做子项 id, after / parent 里的全行 id 换成活 id (#2426 迁移风险第 2 条); 不是看板行返回 null。 */
export function childOfBoardRow(t: TodoItem, rows: ReadonlyMap<string, TodoItem>): TopicChild | null {
  const id = boardLocalId(t);
  if (id === null) return null;
  const local = (ref: string) => {
    const r = rows.get(ref);
    return (r && boardLocalId(r)) ?? ref.split(".").pop() ?? ref;
  };
  const after = [...(t.after ?? []), ...(t.parent ? [t.parent] : [])].map(local).filter((a) => a !== id);
  const state: TodoState = t.state === "dropped" ? "done" : t.state;
  return { id, title: t.title, state, ...(after.length ? { after: [...new Set(after)] } : {}), ...(t.who ? { who: t.who } : {}), ...(t.issue ? { issue: t.issue } : {}) };
}

/** 一行话: "子项 3/5 完成" 一类, 两端议题页头与需要我共用。 */
export function topicChildSummary(children: readonly TopicChild[] | undefined): string {
  const all = children ?? [];
  if (!all.length) return "";
  return `子项 ${all.filter((c) => c.state === "done").length}/${all.length} 完成`;
}

// 议题卡 "关卡" 与 "子项" 两行 (#2543, L7 验收 3 界面层): 两端同一份文案与配色, 安卓 TopicTree.kt 照此写; 子项状态字与看板列同名
export type TopicTreeTone = "default" | "muted" | "primary" | "success" | "warning" | "danger";
export const TOPIC_CHILD_STATE_TEXT: Record<TopicChildState, string> = { open: "待进行", hold: "挂起", doing: "进行中", needs_verify: "待验收", done: "已完成", dropped: "已完成" };
const CHILD_TONE: Record<TopicChildState, TopicTreeTone> = { open: "muted", hold: "warning", doing: "primary", needs_verify: "default", done: "success", dropped: "success" };
// 在做的排前面, 做完的沉底; 同一档保持写入顺序
const CHILD_RANK: Record<TopicChildState, number> = { doing: 0, needs_verify: 1, hold: 2, open: 3, done: 4, dropped: 4 };
const GATE_TONE: Record<TopicGateState, TopicTreeTone> = { pending: "warning", approved: "success", changes: "danger" };
export type TopicTreeRow = { id: string; title: string; sub: string; state: string; tone: TopicTreeTone };
// gate.by / at 原样给, 时间两端各按自己的相对时间写
export type TopicTreeView = { gate?: { text: string; tone: TopicTreeTone; by?: string; at?: number }; summary: string; rows: TopicTreeRow[] };

const ended = (s: TopicChildState) => s === "done" || s === "dropped";

/** 议题卡两行的显示模型: 关卡 chip (有关卡才有), 子项头一句 "子项 x/y 完成" 与每行 标题 / 谁 · issue #N · 等 前置 / 状态 chip。 */
export function topicTreeView(t: { children?: readonly TopicChild[]; gate?: TopicGate }): TopicTreeView {
  const all = t.children ?? [];
  const byId = new Map(all.map((c) => [c.id, c] as const));
  const rows = all
    .map((c, i) => ({ c, i }))
    .sort((a, b) => CHILD_RANK[a.c.state] - CHILD_RANK[b.c.state] || a.i - b.i)
    .map(({ c }): TopicTreeRow => {
      const wait = ended(c.state) ? [] : (c.after ?? []).flatMap((a) => { const p = byId.get(a); return p && !ended(p.state) ? [p.title] : []; });
      const sub = [c.who, c.issue ? `issue #${c.issue}` : "", wait.length ? `等 ${wait.join(", ")}` : ""].filter(Boolean).join(" · ");
      return { id: c.id, title: c.title, sub, state: TOPIC_CHILD_STATE_TEXT[c.state], tone: CHILD_TONE[c.state] };
    });
  const g = t.gate;
  return {
    ...(g ? { gate: { text: TOPIC_GATE_TEXT[g.state], tone: GATE_TONE[g.state], ...(g.by ? { by: g.by } : {}), ...(g.at ? { at: g.at } : {}) } } : {}),
    summary: topicChildSummary(all),
    rows,
  };
}
