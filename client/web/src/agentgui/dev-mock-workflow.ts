// 模拟工作流 (工作流页): 三个定义 (一个写错), 四次运行覆盖 运行中 / 等你回答 / 已暂停 / 完成; 编辑定义在 dev-mock-workflow-edit.ts
// 运行 / 回答 / 继续 / 取消只改内存, 用 workflow 帧推给页面; 运行中的每 1.5 秒走一步
import type { WfDef, WfProblem, WfRun, WfStep, WfStepKind } from "./workflow";
import { mockWorkflowEdit } from "./dev-mock-workflow-edit";

const CWD = "~/code/HX-AIOA";
const MIN = 60_000;
const STEP_MS = 1500;
const now = Date.now();
type Emit = (f: unknown) => void;
type Plan = { name: string; kind: WfStepKind }[];

const TRIAGE: Plan = [
  { name: "test", kind: "command" },
  { name: "analyze", kind: "agent" },
  { name: "approve", kind: "ask" },
  { name: "cooldown", kind: "sleep" },
  { name: "fix", kind: "agent" },
];
const NIGHTLY: Plan = [
  { name: "install", kind: "command" },
  { name: "test", kind: "command" },
  { name: "summary", kind: "agent" },
];
const PLANS: Record<string, { title: string; plan: Plan }> = { "triage-bug": { title: "新 bug 分诊", plan: TRIAGE }, nightly: { title: "每晚跑测试", plan: NIGHTLY } };
const defs: WfDef[] = [
  { name: "triage-bug", title: "新 bug 分诊", triggers: ["手动", "新 issue (标签 bug)"], manual: true, steps: TRIAGE.length, file: ".hxoa/workflows/triage-bug.json" },
  { name: "nightly", title: "每晚跑测试", triggers: ["手动", "每天 02:00"], manual: true, steps: NIGHTLY.length, file: ".hxoa/workflows/nightly.json" },
];
const problems: WfProblem[] = [{ file: ".hxoa/workflows/deploy.json", line: 18, message: "命令里不能写模板, 用环境变量 WF_ISSUE_TITLE, WF_STEP_<名字>_RESULT 等" }];

const done = (name: string, kind: WfStepKind, at: number, result: string, sec = 40, extra: Partial<WfStep> = {}): WfStep => ({ name, kind, status: "completed", attempts: 1, startedAt: at, endedAt: at + sec * 1000, result, ...extra });
const ANALYSIS = "原因: 弱网下重连时 seq 没带上, 探针从头补帧, 列表闪一下。\n方案: HostConn.reconnect 带上 lastSeq; 探针 since 超窗时回 reset。";
const runs: WfRun[] = [
  { runId: "r4", workflow: "nightly", cwd: CWD, title: "每晚跑测试", status: "running", detail: "在跑 test", trigger: "schedule", startedAt: now - 2 * MIN, updatedAt: now - 10_000, endedAt: null, plan: NIGHTLY, steps: [done("install", "command", now - 2 * MIN, "added 492 packages in 23s", 23), { name: "test", kind: "command", status: "running", attempts: 1, startedAt: now - 90_000 }] },
  { runId: "r3", workflow: "triage-bug", cwd: CWD, title: "新 bug 分诊 · #231", status: "waiting", detail: "等回答: approve", trigger: "issues", subject: { kind: "issue", number: 231, title: "弱网下会话列表闪烁", url: "https://github.com/HengXin666/HX-AIOA/issues/231" }, startedAt: now - 25 * MIN, updatedAt: now - 20 * MIN, endedAt: null, plan: TRIAGE, question: { step: "approve", title: `按这个方案修吗?\n${ANALYSIS}`, choices: ["修", "先不修"] }, steps: [done("test", "command", now - 25 * MIN, "Tests: 534 passed, 1 failed\n  conn.reconnect › 带上 seq 补帧", 80), done("analyze", "agent", now - 23 * MIN, ANALYSIS, 160, { sid: "s1" }), { name: "approve", kind: "ask", status: "running", attempts: 1, startedAt: now - 20 * MIN }] },
  { runId: "r2", workflow: "nightly", cwd: CWD, title: "每晚跑测试", status: "paused", detail: "test 失败: 命令退出码 1", trigger: "schedule", startedAt: now - 22 * 60 * MIN, updatedAt: now - 22 * 60 * MIN + 2 * MIN, endedAt: null, plan: NIGHTLY, steps: [done("install", "command", now - 22 * 60 * MIN, "added 492 packages", 20), { name: "test", kind: "command", status: "failed", attempts: 2, detail: "命令退出码 1", startedAt: now - 22 * 60 * MIN + 30_000, endedAt: now - 22 * 60 * MIN + 2 * MIN, result: "FAIL tools/e2e-agent-term.mjs\n  ✕ 终端 resize 后行宽 (timeout)" }] },
  { runId: "r1", workflow: "triage-bug", cwd: CWD, title: "新 bug 分诊 · #228", status: "completed", detail: "全部完成", trigger: "issues", subject: { kind: "issue", number: 228, title: "plugin-sdk-scale 偶发失败", url: "https://github.com/HengXin666/HX-AIOA/issues/228" }, startedAt: now - 3 * 24 * 60 * MIN, updatedAt: now - 3 * 24 * 60 * MIN + 12 * MIN, endedAt: now - 3 * 24 * 60 * MIN + 12 * MIN, plan: TRIAGE, steps: [done("test", "command", now - 4320 * MIN, "534 passed"), done("analyze", "agent", now - 4319 * MIN, "计时没预热, 取多批最快即可", 120, { sid: "s1" }), done("approve", "ask", now - 4317 * MIN, "修", 30), done("cooldown", "sleep", now - 4316 * MIN, "", 5), done("fix", "agent", now - 4316 * MIN, "改了 plugin-sdk-scale.test.ts, 跑 20 次全过", 300, { sid: "s1" })] },
];

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const find = (id: unknown) => {
  const r = runs.find((x) => x.runId === id);
  if (!r) throw new Error(`没有这次运行: ${String(id)}`);
  return r;
};
const summary = (r: WfRun): WfRun => {
  const { steps = [], plan = [], question: _q, ...rest } = r;
  return { ...rest, total: plan.length, done: steps.filter((s) => s.status === "completed").length, step: steps.at(-1)?.name };
};

// 运行中的: 当前步完成, 进下一步; ask 停下等回答; 走完就完成
function advance(r: WfRun, emit: Emit) {
  clearTimeout(timers.get(r.runId));
  if (r.status !== "running") return;
  timers.set(
    r.runId,
    setTimeout(() => {
      const steps = (r.steps ??= []);
      const plan = r.plan ?? [];
      const cur = steps.at(-1);
      const t = Date.now();
      if (cur?.status === "running") Object.assign(cur, { status: "completed", endedAt: t, result: cur.kind === "agent" ? "看过了, 没发现问题。" : cur.kind === "command" ? "ok" : "" });
      const next = plan[steps.length];
      if (!next) Object.assign(r, { status: "completed", detail: "全部完成", endedAt: t });
      else {
        steps.push({ name: next.name, kind: next.kind, status: "running", attempts: 1, startedAt: t });
        if (next.kind === "ask") Object.assign(r, { status: "waiting", detail: `等回答: ${next.name}`, question: { step: next.name, title: "继续往下做吗?", choices: ["继续", "停下"] } });
        else r.detail = `在跑 ${next.name}`;
      }
      r.updatedAt = t;
      emit({ t: "workflow", run: { ...r } });
      advance(r, emit);
    }, STEP_MS),
  );
}

let started = false;
export function mockWorkflow(m: string, p: Record<string, unknown>, emit: Emit): unknown {
  if (!started) {
    started = true;
    advance(runs[0]!, emit);
  }
  switch (m) {
    case "workflow/defs":
      return { defs, problems };
    case "workflow/runs":
      return { runs: runs.map(summary) };
    case "workflow/run":
      return { ...find(p.runId) };
    case "workflow/start": {
      const d = PLANS[String(p.name)];
      if (!d) throw new Error(`没有这个工作流: ${String(p.name)}`);
      const t = Date.now();
      const r: WfRun = { runId: `r${runs.length + 1}`, workflow: String(p.name), cwd: CWD, title: d.title, status: "running", detail: "开始", trigger: "manual", startedAt: t, updatedAt: t, endedAt: null, plan: d.plan, steps: [{ name: d.plan[0]!.name, kind: d.plan[0]!.kind, status: "running", attempts: 1, startedAt: t }] };
      runs.unshift(r);
      advance(r, emit);
      return { ...r };
    }
    case "workflow/answer": {
      const r = find(p.runId);
      if (r.status !== "waiting" || !r.question) throw new Error("这次运行没在等回答");
      const st = r.steps?.find((s) => s.name === r.question?.step);
      if (st) Object.assign(st, { status: "completed", result: String(p.choice), endedAt: Date.now() });
      Object.assign(r, { status: "running", question: null, detail: `已回答: ${String(p.choice)}`, updatedAt: Date.now() });
      advance(r, emit);
      return { ...r };
    }
    case "workflow/resume": {
      const r = find(p.runId);
      if (r.status !== "paused") throw new Error("只有暂停的运行能继续");
      const st = r.steps?.at(-1);
      if (st?.status === "failed") Object.assign(st, { status: "running", attempts: st.attempts + 1, detail: "", startedAt: Date.now() });
      Object.assign(r, { status: "running", detail: "继续", updatedAt: Date.now() });
      advance(r, emit);
      return { ...r };
    }
    case "workflow/cancel": {
      const r = find(p.runId);
      clearTimeout(timers.get(r.runId));
      const st = r.steps?.at(-1);
      if (st?.status === "running") Object.assign(st, { status: "failed", detail: "已取消", endedAt: Date.now() });
      Object.assign(r, { status: "cancelled", detail: "已取消", question: null, endedAt: Date.now(), updatedAt: Date.now() });
      return { ...r };
    }
    default: {
      const r = mockWorkflowEdit(m, p, defs, problems);
      if (r === undefined) throw new Error(`未知方法: ${m}`);
      return r;
    }
  }
}
