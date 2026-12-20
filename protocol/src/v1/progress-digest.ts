import type { HxoaAgentActivity, HxoaOp, HxoaRun, HxoaStep } from "./plugin-hxoa-activity";

// 切点 workspace.progress.digest (#861): hxoad 一条活动 -> 进度卡要的人话: 正在做的计划项, 第几项, 上一项做完了什么, 最近一个动作;
// 检查点与动作都翻成中文, 不出 hxoa 的原始事件名 (start, step, exec 这类)

export type ProgressPrev = { title: string; note?: string };
// ok: 命令成败, 没跑完或不是命令时没有; at: 动作的时刻
export type ProgressAct = { text: string; note?: string; ok?: boolean; at: number };
export type ProgressDigest = { step?: { done: number; total: number; title?: string }; prev?: ProgressPrev; act?: ProgressAct };

// hxoa step <id> start|done|blocked 不带说明时, decision 就是状态词本身, 没有信息
export const CKPT_NOISE = ["start", "done", "blocked", "step", "input"] as const;
// 只是记账的检查点阶段: 计划项开工 / 收尾, 记下用户输入, 声明计划; 不算 "最近动作"
const BOOKKEEPING = new Set(["step", "input", "plan", "mode", "entry", "playbook"]);
const isNoise = (s: string | undefined) => !s || (CKPT_NOISE as readonly string[]).includes(s.trim().toLowerCase());
const PATH_KEEP = 2;
const CMD_MAX = 60;
const NOTE_MAX = 40;
const SEC = 1000;
const MIN = 60;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** 路径只留最后两段, 卡片一行放得下又认得出是哪个文件。 */
export const shortPath = (p: string): string => {
  const parts = p.split("/").filter(Boolean);
  return parts.length > PATH_KEEP ? parts.slice(-PATH_KEEP).join("/") : p;
};
const durText = (ms: number) => {
  const s = Math.round(ms / SEC);
  return s < MIN ? `${s} 秒` : `${Math.round(s / MIN)} 分钟`;
};

const WRITE_VERB: Record<string, string> = { write: "改了", patch: "改了", rm: "删了", mv: "挪了", mkdir: "建了目录" };
const OP_VERB: Record<string, string> = { read: "读了", ls: "看了目录", grep: "搜了", tar: "下载了", commit: "提交了", merge: "合并了" };
const OP_ONLY: Record<string, string> = { connect: "连上了工作区", bye: "结束了会话" };
const isCmd = (o: Pick<HxoaOp, "op">) => o.op === "exec" || o.op === "run";

/** 一个动作的人话; 只是记账的检查点返回 null (跳过, 看更早的一条)。 */
export function opText(o: HxoaOp): Omit<ProgressAct, "at"> | null {
  if (isCmd(o)) {
    const res = o.ok === undefined ? undefined : o.ok ? "通过" : "失败";
    const note = [res, o.dur !== undefined ? durText(o.dur) : undefined].filter(Boolean).join(" · ");
    return { text: `跑了 ${cut(o.target, CMD_MAX)}`, ...(note ? { note } : {}), ...(o.ok !== undefined ? { ok: o.ok } : {}) };
  }
  if (o.op === "write") return { text: `${WRITE_VERB[o.act ?? "write"] ?? WRITE_VERB.write} ${shortPath(o.target)}` };
  if (o.op === "ckpt") {
    const phase = (o.act ?? "").toLowerCase();
    if (BOOKKEEPING.has(phase) || isNoise(o.target)) return null;
    return { text: `记下 ${ckptPhaseLabel(phase)}: ${cut(o.target, CMD_MAX)}` };
  }
  if (OP_ONLY[o.op]) return { text: OP_ONLY[o.op]! };
  const verb = OP_VERB[o.op];
  return verb ? { text: `${verb} ${o.op === "grep" ? cut(o.target, CMD_MAX) : shortPath(o.target)}` } : null;
}

/** 正在跑的命令。 */
const runText = (r: HxoaRun): Omit<ProgressAct, "at"> => ({ text: `正在跑 ${cut(r.target, CMD_MAX)}` });

// hxoa 检查点的常见阶段写中文; 认不出的原样 (进度卡, 群信息工作区段, hxoa 活动页同用)
const CKPT_PHASE: Record<string, string> = { mode: "选流程", plan: "计划", research: "调研", investigate: "调研", design: "设计", impl: "实现", implement: "实现", code: "实现", fix: "修复", test: "测试", verify: "验证", review: "评审", ship: "提交", pr: "提交", done: "完成", block: "卡住", blocked: "卡住", stuck: "卡住", step: "进展", input: "新要求", start: "开工", entry: "开工", playbook: "选流程" };
export const ckptPhaseLabel = (phase: string): string => CKPT_PHASE[phase.toLowerCase()] ?? phase;

/** 检查点怎么写给人看: 阶段中文 + 决定; 只有状态词没有说明的 (hxoa step a5 start) 返回 null 不显示。 */
export function ckptHuman(phase: string, decision: string): { label: string; text: string } | null {
  if (isNoise(decision) && (BOOKKEEPING.has(phase.toLowerCase()) || isNoise(phase))) return null;
  const text = isNoise(decision) ? ckptPhaseLabel(phase) : decision;
  return { label: ckptPhaseLabel(phase), text };
}

const prevOf = (s: HxoaStep | undefined): ProgressPrev | undefined => {
  const title = s?.title?.trim();
  if (!s || !title) return undefined;
  return { title, ...(s.note && !isNoise(s.note) && s.note !== title ? { note: cut(s.note, NOTE_MAX) } : {}) };
};

function lastIndex<T>(xs: readonly T[], f: (x: T) => boolean): number {
  for (let i = xs.length - 1; i >= 0; i--) if (f(xs[i]!)) return i;
  return -1;
}

/** 计划: 结构化计划项优先 (正在做或卡住的那项, 都没有时最后做完的), 上一项是它之前最后做完的; 老 hxoad 退回 plan 的标题表。 */
function planOf(a: HxoaAgentActivity): Pick<ProgressDigest, "step" | "prev"> {
  const all = a.steps ?? [];
  const plan = all.filter((s) => s.src === "plan");
  if (plan.length) {
    let i = plan.findIndex((s) => s.state === "current" || s.state === "blocked");
    const done = plan.filter((s) => s.state === "done").length;
    if (i < 0) i = done >= plan.length ? lastIndex(plan, (s) => s.state === "done") : plan.findIndex((s) => s.state === "pending");
    const cur = plan[i];
    const before = plan.slice(0, Math.max(i, 0));
    const prev = prevOf(i < 0 || cur?.state === "done" ? cur : before[lastIndex(before, (s) => s.state === "done")]);
    return { step: { done, total: plan.length, ...(cur?.title && cur.state !== "done" ? { title: cur.title } : {}) }, ...(prev ? { prev } : {}) };
  }
  const prev = prevOf(all[lastIndex(all, (s) => s.src === "ckpt" && s.state === "done")]);
  const p = a.plan;
  if (!p || !p.steps.length) return prev ? { prev } : {};
  const title = p.steps[Math.min(p.done, p.steps.length - 1)];
  return { step: { done: p.done, total: p.steps.length, ...(title ? { title } : {}) }, ...(prev ? { prev } : {}) };
}

/** 切点 workspace.progress.digest 的 core: 实现: 计划项, 上一项做完了什么, 最近动作 (在跑的命令优先, 否则最新一条不是记账的动作)。 */
export function laneDigest(a: HxoaAgentActivity): ProgressDigest {
  const out: ProgressDigest = planOf(a);
  if (a.current) {
    const at = Date.parse(a.current.since);
    out.act = { ...runText(a.current), at: Number.isFinite(at) ? at : 0 };
    return out;
  }
  for (const o of a.recent) {
    const t = opText(o);
    if (!t) continue;
    const at = Date.parse(o.at);
    out.act = { ...t, at: Number.isFinite(at) ? at : 0 };
    break;
  }
  return out;
}
