import { cardFactsOf } from "./agent-adapters";
import type { DispatchMode } from "./mapping";
import { ckptHuman, ckptPhaseLabel, type ProgressAct, type ProgressPrev } from "./progress-digest";
import { viewSeriesOf, type ViewCell, type ViewLine, type ViewLink, type ViewPlan, type ViewTone } from "./plugin-view";

// 进度卡 (#612 P11, 设计 docs/design/workspace-mapping.md 第 8 节): 群里派的活 (或 Hark 对话里派的) 一张卡, 消息 data.progress;
// 卡片换内容时同一个消息 id 重发 (dedupeKey), 两端都用 Agent 卡件 (KitAgentCard) 画
export const PROGRESS_STATES = ["queued", "working", "blocked", "done"] as const;
export type ProgressState = (typeof PROGRESS_STATES)[number];
export const PROGRESS_STATE_LABEL: Record<ProgressState, string> = { queued: "待开工", working: "工作中", blocked: "需要你看", done: "已完成" };
// group: 群里 @ 派的; hark: 在 Hark 对话里派的, 按分支名或检查点里的 #N 认出来
export const PROGRESS_ORIGINS = ["group", "hark"] as const;
export type ProgressOrigin = (typeof PROGRESS_ORIGINS)[number];
// 同一张卡两次换内容至少隔这么久 (AGENTS.md 第 6 节: 任务进度最多每 30 秒写一次); 状态变了不等
export const PROGRESS_THROTTLE_MS = 30_000;
// 检查点阶段是这些时算卡住 (hxoa ckpt block "..."), 卡片标 "需要你看"
export const PROGRESS_BLOCK_PHASES = ["block", "blocked", "stuck", "卡住"] as const;
export const PROGRESS_DEDUPE_PREFIX = "progress:";
export const PROGRESS_FROM_HARK = "在 Hark 对话里派的活";
// 群里 @ Hark 派活不接 (Hark 不常驻群领单): 只回这一句, 不出卡
export const PROGRESS_HARK_GROUP = "Hark 只在主人的 Hark 对话里接活, 这次没有派出去。去 Hark 对话里说, 它开工后这里会自动出进度卡。";

// items: 计划的各项标题 (#827, hxoa 计划), 前端画成 To Do 清单; 至多 PROGRESS_STEP_ITEMS 项, 每项至多 PROGRESS_STEP_ITEM_MAX 字
export type ProgressStep = { done: number; total: number; title?: string; items?: string[] };
export const PROGRESS_STEP_ITEMS = 20;
export const PROGRESS_STEP_ITEM_MAX = 60;
/** 计划项整理成能上卡的样子: 去空, 截长, 限条数。 */
export const progressItems = (v: unknown): string[] | undefined => {
  const out = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, PROGRESS_STEP_ITEMS).map((x) => x.trim().slice(0, PROGRESS_STEP_ITEM_MAX)) : [];
  return out.length ? out : undefined;
};
export type ProgressPr = { number: number; url: string };
export type ProgressCkpt = { phase: string; text: string; at: number };
export type ProgressCard = {
  issue: number;
  title?: string;
  url?: string;
  agent: string;
  state: ProgressState;
  origin: ProgressOrigin;
  step?: ProgressStep;
  branch?: string;
  pr?: ProgressPr;
  ckpt?: ProgressCkpt;
  // 卡点或最后一次出错 (hxoa attention / last_err, 或 block 阶段的检查点)
  blocker?: string;
  // 上一个计划项做完了什么, 最近一个动作的人话 (#861, 切点 workspace.progress.digest)
  prev?: ProgressPrev;
  act?: ProgressAct;
  at: number;
};

// 切点 workspace.card.update 的事件: Agent 的一次进度 (推送心跳或群工作区状态), PR 打开 / 合入 / 关掉
// diffHash / testsPassed / toolSeq (#2424 停滞指纹): 工作树 diff 哈希, 测试通过数, 工具调用序列哈希; hxoad 心跳或 hxoa ckpt 带上才有
export type ProgressAgentEvent = { kind: "agent"; at: number; working?: boolean; ended?: boolean; step?: ProgressStep; ckpt?: ProgressCkpt; branch?: string; blocker?: string; prev?: ProgressPrev; act?: ProgressAct; diffHash?: string; testsPassed?: number; toolSeq?: string };
export type ProgressPrEvent = { kind: "pr"; at: number; action: "opened" | "merged" | "closed"; pr: ProgressPr };
export type ProgressEvent = ProgressAgentEvent | ProgressPrEvent;

const blocked = (c?: ProgressCkpt) => !!c && (PROGRESS_BLOCK_PHASES as readonly string[]).includes(c.phase.toLowerCase());

/** 切点 workspace.card.update 的 core: 实现 (第 8 节的表): 进度填计划与检查点, 卡点标需要你看, 开 PR 填链接, 合入收卡; 收了的卡不再变。 */
export function cardStep(card: ProgressCard, ev: ProgressEvent): ProgressCard {
  if (card.state === "done") return card;
  if (ev.kind === "pr") {
    if (ev.action === "merged") return { ...card, pr: ev.pr, state: "done", at: ev.at };
    if (ev.action === "opened") return { ...card, pr: ev.pr, at: ev.at };
    return card.pr?.number === ev.pr.number ? { ...card, pr: ev.pr, at: ev.at } : card;
  }
  const next: ProgressCard = { ...card, at: ev.at };
  if (ev.step) {
    const s = ev.step.title || ev.step.done !== card.step?.done || !card.step?.title ? ev.step : { ...ev.step, title: card.step.title };
    next.step = s.items || !card.step?.items || s.total !== card.step.total ? s : { ...s, items: card.step.items };
  }
  if (ev.ckpt) next.ckpt = ev.ckpt;
  if (ev.branch) next.branch = ev.branch;
  if (ev.prev) next.prev = ev.prev;
  if (ev.act) next.act = ev.act;
  const block = ev.blocker ?? (blocked(ev.ckpt) ? ev.ckpt!.text || ev.ckpt!.phase : undefined);
  if (block) next.blocker = block;
  else if (ev.ckpt || ev.step) delete next.blocker;
  const moved = !!(ev.working || ev.step || ev.ckpt);
  next.state = next.blocker ? "blocked" : moved || card.state !== "queued" ? "working" : "queued";
  return next;
}

/** "第 n/m 步 · 标题": n 是正在做的那步 (做完时是 m), 没有计划返回空串。 */
// 只说状态不说在做什么的空词 (#879): 不当步骤名, 标题或此刻动态显示; 比较时去空白, 不分大小写
export const PROGRESS_EMPTY_WORDS = ["start", "started", "step", "doing", "working", "running", "done", "开工", "开始", "工作中", "进行中", "在做", "上游已开始", "首条回复到"] as const;
// 有计划却没上报步骤名时, 第几步后面写这个, 不留空也不摆空词 (#879)
export const PROGRESS_STEP_UNNAMED = "未上报步骤名";
export const isEmptyWord = (s: string | undefined): boolean => !s?.trim() || (PROGRESS_EMPTY_WORDS as readonly string[]).includes(s.trim().toLowerCase());

/** 正在做的那步叫什么 (#879): 上报的步骤名, 没有就取计划项里正在做的那项; 空词不算, 都没有为 undefined。 */
export function stepNameOf(s: ProgressStep | undefined): string | undefined {
  if (!s) return undefined;
  const item = s.items?.[Math.min(s.done, s.items.length - 1)];
  return [s.title, item].map((x) => x?.trim()).find((x): x is string => !isEmptyWord(x));
}

/** 所有工作中进度入口同一口径 (#879): "第 n/m 步 · 步骤名", 没名字时写未上报步骤名; 没有计划为空串。 */
export function progressStepLine(s: ProgressStep | undefined): string {
  const n = progressStepText(s ? { done: s.done, total: s.total } : undefined);
  return n ? `${n} · ${stepNameOf(s) ?? PROGRESS_STEP_UNNAMED}` : "";
}

export function progressStepText(s?: ProgressStep): string {
  if (!s || s.total <= 0) return "";
  const n = Math.min(s.done + 1, s.total);
  return `第 ${n}/${s.total} 步${s.title ? ` · ${s.title}` : ""}`;
}

/** 两张卡显示上有没有不同 (不看 at, 最近动作只看文字): 没变就不重发消息。 */
const shape = (c: ProgressCard) => ({ ...c, at: 0, ...(c.act ? { act: { ...c.act, at: 0 } } : {}) });
export const sameCard = (a: ProgressCard, b: ProgressCard): boolean => JSON.stringify(shape(a)) === JSON.stringify(shape(b));

const DISPATCH_RE = /(?:^|[\s,，:：])做\s*#(\d{1,7})(?!\d)/;
const RESET_RE = /新任务|重置会话/;

/** 群里 @ Agent 的正文是不是派活指令 "做 #N" (可带说明; 带 "新任务" 或 "重置会话" 先重置会话); 不是返回 null。 */
export function parseDispatch(text: string): { issue: number; mode: DispatchMode } | null {
  const m = DISPATCH_RE.exec(text);
  if (!m) return null;
  return { issue: Number(m[1]), mode: RESET_RE.test(text) ? "reset" : "continue" };
}

// worker 分支 hxoa/<身份>-<issue 号>-<短名>; hxoa 自己建的 hxoa/<身份>-<令牌 id> 令牌 id 是 8 位十六进制, 不会当成 issue 号
const BRANCH_RE = /^hxoa\/[A-Za-z0-9_.]+?-(\d{1,6})(?:-|$)/;
const TEXT_ISSUE_RE = /#(\d{1,7})(?!\d)/;

/** 分支名里的 issue 号, 认不出返回 null。 */
export function issueOfBranch(branch: string | undefined): number | null {
  const m = branch ? BRANCH_RE.exec(branch) : null;
  return m ? Number(m[1]) : null;
}

/** 检查点等文字里第一个 #N。 */
export function issueOfText(text: string | undefined): number | null {
  const m = text ? TEXT_ISSUE_RE.exec(text) : null;
  return m ? Number(m[1]) : null;
}

const CLOSES_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s*#(\d{1,7})(?!\d)/gi;

/** PR 正文里 Closes / Fixes / Resolves #N 指向的 issue 号 (GitHub 合入时自动关的那些)。 */
export function closesIssues(body: string): number[] {
  return [...new Set([...body.matchAll(CLOSES_RE)].map((m) => Number(m[1])))];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isStr = (v: unknown): v is string => typeof v === "string";
const optStr = (o: Obj, k: string) => (isStr(o[k]) && o[k] ? { [k]: o[k] as string } : {});

function prevOf(v: unknown): ProgressPrev | undefined {
  if (!isObj(v) || !isStr(v.title) || !v.title) return undefined;
  return { title: v.title, ...optStr(v, "note") };
}

function actOf(v: unknown): ProgressAct | undefined {
  if (!isObj(v) || !isStr(v.text) || !v.text) return undefined;
  return { text: v.text, ...optStr(v, "note"), ...(typeof v.ok === "boolean" ? { ok: v.ok } : {}), at: isCount(v.at) ? v.at : 0 };
}

function stepOf(v: unknown): ProgressStep | undefined {
  if (!isObj(v) || !isCount(v.done) || !isCount(v.total) || v.total <= 0) return undefined;
  const items = progressItems(v.items);
  return { done: Math.min(v.done, v.total), total: v.total, ...optStr(v, "title"), ...(items ? { items } : {}) };
}

/** 客户端读 data.progress: 认不出的字段丢掉, 缺 issue / agent / 状态的整张当没有 (退回普通消息)。 */
export function parseProgressCard(raw: unknown): ProgressCard | null {
  if (!isObj(raw) || !isCount(raw.issue) || !isStr(raw.agent) || !raw.agent) return null;
  if (!(PROGRESS_STATES as readonly unknown[]).includes(raw.state)) return null;
  const pr = isObj(raw.pr) && isCount(raw.pr.number) && isStr(raw.pr.url) ? { number: raw.pr.number, url: raw.pr.url } : undefined;
  const ck = isObj(raw.ckpt) && isStr(raw.ckpt.phase) && isStr(raw.ckpt.text) && isCount(raw.ckpt.at) ? { phase: raw.ckpt.phase, text: raw.ckpt.text, at: raw.ckpt.at } : undefined;
  const step = stepOf(raw.step);
  const prev = prevOf(raw.prev);
  const act = actOf(raw.act);
  return {
    issue: raw.issue,
    ...optStr(raw, "title"),
    ...optStr(raw, "url"),
    agent: raw.agent,
    state: raw.state as ProgressState,
    origin: (PROGRESS_ORIGINS as readonly unknown[]).includes(raw.origin) ? (raw.origin as ProgressOrigin) : "group",
    ...(step ? { step } : {}),
    ...optStr(raw, "branch"),
    ...(pr ? { pr } : {}),
    ...(ck ? { ckpt: ck } : {}),
    ...optStr(raw, "blocker"),
    ...(prev ? { prev } : {}),
    ...(act ? { act } : {}),
    at: isCount(raw.at) ? raw.at : 0,
  };
}

/** 旧客户端与通知里的一行: "#12 标题 · 在做 · 第 2/3 步"。 */
export function progressText(c: ProgressCard): string {
  return [`#${c.issue}${c.title ? ` ${c.title}` : ""}`, PROGRESS_STATE_LABEL[c.state], progressStepText(c.step)].filter(Boolean).join(" · ");
}

// ---- 切点 ui.chat.card.progress 的 core: 实现: 卡片 -> 显示模型, 两端再画成 KitAgentCard (安卓 proto/ProgressCard.kt 同规则, 样例 fixtures/progress-card/faces.json) ----
// 在做蓝, 已完成绿 (与进度条同色), 需要你看黄, 待开工灰
export const PROGRESS_STATE_TONE: Record<ProgressState, ViewTone> = { queued: "muted", working: "primary", blocked: "warning", done: "success" };
// Hark 这类只在自己对话里干活的: 小事实里多一格 "Hark: 在 Hark 对话里发需求, 它在那里回复" (手机宽度放不进标题行)
export const PROGRESS_BLOCKER_LABEL = "卡点";
export const PROGRESS_PLAN_DONE = "计划做完";
// hxoa 检查点的常见阶段写中文; 认不出的原样 (进度卡与群信息工作区段同用)
export const ckptPhaseText = ckptPhaseLabel;
export const PROGRESS_PREV_LABEL = "上一步";
export const PROGRESS_ACT_LABEL = "最近";
export type ProgressFace = {
  prefix?: string;
  title: string;
  state: { label: string; tone: ViewTone };
  series: number;
  plan?: ViewPlan;
  ckpt?: ViewLine;
  now?: ViewLine;
  err?: ViewLine;
  facts: ViewCell[];
  links: ViewLink[];
};

function planOf(c: ProgressCard): ViewPlan | undefined {
  if (!c.step) return undefined;
  const i = c.state === "done" ? c.step.total : c.step.done;
  return { i, n: c.step.total, step: i >= c.step.total ? (stepNameOf(c.step) ?? PROGRESS_PLAN_DONE) : (stepNameOf(c.step) ?? PROGRESS_STEP_UNNAMED) };
}

/** 检查点一行: 卡住的 (block 阶段) 警示色排第一; 否则上一个计划项做完了什么; 再否则翻成人话的最近检查点, 只有状态词的 (start) 不画。 */
function ckptLineOf(c: ProgressCard): ViewLine | undefined {
  const ck = c.ckpt;
  const time = (at: number) => ({ time: { at, fmt: "ago" as const } });
  if (ck && blocked(ck)) return { label: ckptPhaseText(ck.phase), text: ck.text || ckptPhaseText(ck.phase), tone: "warning", ...time(ck.at) };
  if (c.prev) return { label: PROGRESS_PREV_LABEL, text: c.prev.title, ...(c.prev.note ? { note: c.prev.note } : {}) };
  const h = ck ? ckptHuman(ck.phase, ck.text) : null;
  return h && ck ? { ...h, ...time(ck.at) } : undefined;
}

/** 最近一个动作: "最近 跑了 pnpm build · 通过 · 38 秒", 失败的警示色。 */
const actLineOf = (a?: ProgressAct): ViewLine | undefined =>
  a ? { label: PROGRESS_ACT_LABEL, text: a.text, ...(a.note ? { note: a.note } : {}), ...(a.ok === false ? { tone: "warning" as const } : {}), ...(a.at ? { time: { at: a.at, fmt: "ago" as const } } : {}) } : undefined;

/** 进度卡怎么显示: 标题 "#12 标题", 状态词与语气, 色条按 Agent 名, 计划 (正在做的计划项), 上一步或检查点 (block 阶段警示色), 最近动作, 卡点 (与检查点同文不重复), 小事实 (Hark 卡多一格说明), issue 与 PR 外链。 */
export function progressFace(c: ProgressCard): ProgressFace {
  const ck = c.ckpt;
  const pr = c.pr;
  const plan = planOf(c);
  const ckpt = ckptLineOf(c);
  const now = c.state === "done" ? undefined : actLineOf(c.act);
  return {
    ...(c.title ? { prefix: `#${c.issue} `, title: c.title } : { title: `#${c.issue}` }),
    state: { label: PROGRESS_STATE_LABEL[c.state], tone: PROGRESS_STATE_TONE[c.state] },
    series: viewSeriesOf(c.agent),
    ...(plan ? { plan } : {}),
    ...(ckpt ? { ckpt } : {}),
    ...(now ? { now } : {}),
    ...(c.blocker && c.blocker !== ck?.text ? { err: { label: PROGRESS_BLOCKER_LABEL, text: c.blocker, tone: "warning" as const } } : {}),
    // 发送者就是这个 Agent (头像与名字在卡上方), 小事实不再写一遍
    facts: [...cardFactsOf(c.origin), ...(c.branch ? [{ label: "分支", value: c.branch }] : []), ...(pr ? [{ label: "PR", value: `#${pr.number}` }] : [])],
    links: [...(c.url ? [{ label: `Issue #${c.issue}`, url: c.url }] : []), ...(pr ? [{ label: `PR #${pr.number}`, url: pr.url }] : [])],
  };
}

// ---- 切点 ui.chat.agent.work (#779): 群里一个 Agent 此刻在做的活 = 它在本群最新一张未完成的进度卡, 没有卡时是它在 hxoa 里此刻的进度 (#807); 输入框上方工作中胶囊的弹层与右栏 Agent 行都读它 ----
// 入参: bot (id 与服务端随 GET /chats/{channel}/ctx 给的 card 与 progress), cards (已加载消息里的进度卡与发送者 id), live (在线状态里它此刻在做什么); 结果: 一行的显示模型, 没有在做的活为 null
export const POINT_AGENT_WORK = "ui.chat.agent.work";
// 没有进度卡的 Agent 在 hxoa 里此刻的进度 (#807, 切点 agent.work.card): 形状是进度卡去掉 agent 与 origin, issue 认得出才有 (分支名或检查点里的 #N); 服务端从内存心跳拼, 不落库
export type AgentProgress = Omit<ProgressCard, "issue" | "agent" | "origin"> & { issue?: number };
export type AgentWork = {
  issue?: number;
  // "#12 标题", 没标题时 "#12"; 没有 issue 时是当前那步, 检查点或分支
  title: string;
  url?: string;
  state: { key: ProgressState; label: string; tone: ViewTone };
  // "第 2/5 步 · 当前那步叫什么" (#879, 没上报名字写未上报步骤名); ratio 是进度条 0 到 1
  step?: string;
  ratio?: number;
  // To Do 清单 (#827): 计划各项, done 已做, now 正在做, todo 待做; 没上报计划项时没有
  todo?: { text: string; state: AgentTodoState }[];
  // 最近检查点 (阶段: 文字), 卡点优先; 都没有时是此刻动态
  note?: string;
  pr?: ProgressPr;
  // 右栏次行: "#12 · 第 2/5 步 · 在做"; 没有 issue 时 "第 2/5 步 · 在做"
  line: string;
  at: number;
  // 来自服务端此刻的 hxoa 心跳 (#807, 不是可能已旧的卡): 它此刻就在干活
  fresh?: boolean;
};
export type AgentTodoState = "done" | "now" | "todo";
export type AgentWorkInput = { bot: { id: string; card?: ProgressCard; progress?: AgentProgress }; cards: readonly { from: string; card: ProgressCard }[]; live?: string };

/** 这张卡算不算 "正在干活" (胶囊里没在线动态也列出它): 在做与需要你看。 */
export const agentWorkBusy = (w: Pick<AgentWork, "state">): boolean => w.state.key === "working" || w.state.key === "blocked";

/** 一张卡或一份无卡进度画成一行: 第几步后面总跟步骤名 (#879), 检查点只留人话, 空词 (start, 工作中, 上游已开始) 不进标题与动态。 */
function workLine(c: AgentProgress, live?: string): AgentWork {
  const s = c.step;
  const step = progressStepLine(s);
  const name = stepNameOf(s);
  const ck = c.ckpt;
  const ckh = ck ? ckptHuman(ck.phase, ck.text) : null;
  const ckText = ckh && !isEmptyWord(ckh.text) ? `${ckh.label}: ${ckh.text}` : undefined;
  const liveText = isEmptyWord(live) ? undefined : live?.trim();
  const label = PROGRESS_STATE_LABEL[c.state];
  const n = c.issue;
  const title = n !== undefined ? (c.title ? `#${n} ${c.title}` : `#${n}`) : (name ?? (ckh && !isEmptyWord(ckh.text) ? ckh.text : undefined) ?? c.branch ?? liveText ?? PROGRESS_STEP_UNNAMED);
  const rawNote = c.blocker ?? ckText ?? liveText;
  const same = (x: string, y: string | undefined) => !!y && (x === y || x.endsWith(`: ${y}`));
  const note = rawNote && !same(rawNote, name) && !(n === undefined && same(rawNote, title)) ? rawNote : undefined;
  const todo = s?.items?.map((text, i): { text: string; state: AgentTodoState } => ({ text, state: i < s.done || c.state === "done" ? "done" : i === s.done ? "now" : "todo" }));
  return {
    ...(n !== undefined ? { issue: n } : {}),
    title,
    ...(c.url ? { url: c.url } : {}),
    state: { key: c.state, label, tone: PROGRESS_STATE_TONE[c.state] },
    ...(s && step ? { step, ratio: Math.min(s.done, s.total) / s.total } : {}),
    ...(note ? { note } : {}),
    ...(todo?.length ? { todo } : {}),
    ...(c.pr ? { pr: c.pr } : {}),
    line: [n !== undefined ? `#${n}` : "", step, label].filter(Boolean).join(" · "),
    at: c.at,
  };
}

/** 切点 ui.chat.agent.work 的 core: 服务端的卡与消息流里同一个发送者的卡按 issue 合并 (at 新的赢), 去掉已完成的, 取最新的一张画成一行; 没有卡时画服务端给的此刻进度; 都没有返回 null。 */
export function agentWorkOf({ bot, cards, live }: AgentWorkInput): AgentWork | null {
  const by = new Map<number, ProgressCard>();
  for (const c of [...(bot.card ? [bot.card] : []), ...cards.filter((x) => x.from === bot.id).map((x) => x.card)]) {
    const had = by.get(c.issue);
    if (!had || c.at >= had.at) by.set(c.issue, c);
  }
  const c = [...by.values()].filter((x) => x.state !== "done").sort((a, b) => b.at - a.at)[0];
  if (c) return workLine(c, live);
  return bot.progress && bot.progress.state !== "done" ? { ...workLine(bot.progress, live), fresh: true } : null;
}
