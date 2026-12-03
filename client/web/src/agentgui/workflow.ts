// 工作流页的数据形状 (探针 workflow/defs, runs, run), 状态的文字 / 颜色, 筛选
export type WfStatus = "running" | "waiting" | "paused" | "completed" | "stopped" | "skipped" | "cancelled";
export type WfStepKind = "command" | "agent" | "ask" | "sleep" | "wait";
export type WfStepStatus = "running" | "completed" | "failed";
export type WfStep = { name: string; kind: WfStepKind; status: WfStepStatus; attempts: number; detail?: string | null; result?: unknown; sid?: string; wakeAt?: number; startedAt: number; endedAt?: number | null };
export type WfQuestion = { step: string; title: string; choices: string[] };
export type WfSubject = { kind: string; number?: number; title?: string; url?: string };
export type WfRun = { runId: string; workflow: string; cwd: string; title: string; status: WfStatus; detail?: string | null; startedAt: number; updatedAt: number; endedAt?: number | null; subject?: WfSubject; trigger?: string; steps?: WfStep[]; plan?: { name: string; kind: WfStepKind }[]; question?: WfQuestion | null; total?: number; done?: number; step?: string };
export type WfDef = { name: string; title?: string; triggers: string[]; manual?: boolean; steps: number; file?: string };
export type WfProblem = { file: string; line?: number; message: string };

/** 时间可能是毫秒数或 ISO 串, 统一成毫秒 */
export const ms = (t: unknown): number => (typeof t === "number" ? t : typeof t === "string" ? Date.parse(t) || 0 : 0);

export const STATUS_ZH: Record<WfStatus, string> = { running: "运行中", waiting: "等你回答", paused: "已暂停", completed: "完成", stopped: "已停止", skipped: "跳过", cancelled: "已取消" };
export const STATUS_TONE: Record<WfStatus, string> = { running: "text-info", waiting: "text-warning", paused: "text-destructive", completed: "text-success", stopped: "text-muted-foreground", skipped: "text-muted-foreground", cancelled: "text-muted-foreground" };
export const STEP_ZH: Record<WfStepKind, string> = { command: "命令", agent: "Agent", ask: "提问", sleep: "等待", wait: "等待" };

/** 还没结束的 (要人管的排前面): 等你 > 暂停 > 运行中 */
export const LIVE: WfStatus[] = ["waiting", "paused", "running"];
export const isLive = (s: WfStatus): boolean => LIVE.includes(s);

export type RunFilter = "live" | "done" | "all";
export const RUN_FILTERS: { value: RunFilter; label: string }[] = [
  { value: "live", label: "进行中" },
  { value: "done", label: "已结束" },
  { value: "all", label: "全部" },
];
export function filterRuns(runs: WfRun[], f: RunFilter, workflow = ""): WfRun[] {
  return runs
    .filter((r) => (f === "all" || isLive(r.status) === (f === "live")) && (!workflow || r.workflow === workflow))
    .sort((a, b) => (isLive(a.status) && isLive(b.status) ? LIVE.indexOf(a.status) - LIVE.indexOf(b.status) : 0) || ms(b.updatedAt) - ms(a.updatedAt));
}

/** 进度: 完成的步数 / 总步数 (定义里的步数未知时按已出现的步算) */
export function progress(r: WfRun): { done: number; total: number } {
  const steps = r.steps ?? [];
  const done = r.done ?? steps.filter((s) => s.status === "completed").length;
  return { done, total: Math.max(r.total ?? 0, r.plan?.length ?? 0, steps.length, done) };
}

/** 详情的步骤表: 计划里每一步, 跑过的带上实际状态, 没跑到的标 pending */
export type WfRow = { name: string; kind: WfStepKind; state: WfStepStatus | "pending"; step?: WfStep };
export function stepRows(r: WfRun): WfRow[] {
  const steps = r.steps ?? [];
  const plan = r.plan?.length ? r.plan : steps.map((s) => ({ name: s.name, kind: s.kind }));
  return plan.map((p) => {
    const st = steps.find((s) => s.name === p.name);
    return { name: p.name, kind: p.kind, state: st?.status ?? "pending", step: st };
  });
}

export const TRIGGER_ZH: Record<string, string> = { manual: "手动", schedule: "定时", issues: "新 issue", pullRequests: "新 PR" };

/** 一步的结果写成一行给人看 */
export function resultText(v: unknown, max = 400): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v, null, 2);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** 用时: 秒 / 分 / 小时 */
export function took(from: number, to: number): string {
  const s = Math.max(0, Math.round((to - from) / 1000));
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
}
