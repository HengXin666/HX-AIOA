// 工作流运行时 (#221 第二部分): 定义校验 (文件 + 行号), 手动跑完 command/agent/ask/sleep, 失败暂停后继续,
// 取消, 探针重启接着跑, 定时与新 issue 触发 (假时钟, 假 gh)
// 用法: node tools/e2e-agent-workflow.mjs   (不需要服务端; 假 createSession / prompt, 临时目录)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startWorkflowEngine, workflowHx } from "./probe-agent-workflow.mjs";

const WAIT_MS = 10_000;
const POLL_MS = 20;
const DIR = [".hxoa", "workflows"];
const BAD_FILE = ".hxoa/workflows/bad.json";
const NODE_OK = 'node -e "console.log(42)"';
const MIN_MS = 60_000;

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const fails = (p) => Promise.resolve().then(p).then(() => "", (e) => e.message);
const json = (v) => JSON.stringify(v);

function project(defs) {
  const cwd = tmp("wf-repo-");
  fs.mkdirSync(path.join(cwd, ...DIR), { recursive: true });
  for (const [f, v] of Object.entries(defs)) fs.writeFileSync(path.join(cwd, ...DIR, f), typeof v === "string" ? v : JSON.stringify(v, null, 2));
  return cwd;
}

// 假 Agent: 记下收到的提示, 回 "完成: <提示>"
function fakeDeps(home, extra = {}) {
  const prompts = [];
  const events = [];
  let n = 0;
  return {
    home,
    prompts,
    events,
    createSession: async (p) => ({ sid: `s${++n}`, cwd: p.cwd }),
    prompt: async (sid, text) => {
      prompts.push({ sid, text });
      return `完成: ${text}`;
    },
    onRun: (r) => events.push(r),
    ...extra,
  };
}

async function until(fn, what) {
  const end = Date.now() + WAIT_MS;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`等待超时: ${what}`);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
const runOf = (deps, runId) => workflowHx(deps, "workflow/run", { runId });
const reach = (deps, runId, status) => until(async () => {
  const r = await runOf(deps, runId);
  return r.status === status ? r : null;
}, `${runId} 到 ${status}`);

async function validation() {
  const bad = `{
  "name": "bad",
  "triggers": [
    { "kind": "schedule", "every": "2x" }
  ],
  "steps": [
    { "name": "a", "kind": "agent", "prompt": "看看 {{steps.b.result}}" },
    { "name": "b", "kind": "fly" },
    { "name": "c", "kind": "command", "run": "echo {{issue.title}}" }
  ]
}
`;
  const cwd = project({
    "bad.json": bad,
    "broken.json": '{\n  "name": "broken",\n  "steps": [\n    { "name": "a" "kind": "sleep" }\n  ]\n}\n',
    "good.json": {
      name: "good",
      title: "好的",
      triggers: [{ kind: "manual" }, { kind: "schedule", every: "1h" }, { kind: "schedule", at: "09:00" }, { kind: "issues", labels: ["bug"] }, { kind: "schedule", at: "18:30", weekdays: [1, 3] }],
      steps: [{ name: "t", kind: "command", run: "npm test" }],
    },
  });
  const deps = fakeDeps(tmp("wf-home-"));
  const r = await workflowHx(deps, "workflow/defs", { cwd });
  const at = (line, re) => r.problems.some((x) => x.file === BAD_FILE && x.line === line && re.test(x.message));
  check("校验: 定时 every 写错, 指到第 4 行", at(4, /every/), json(r.problems));
  check("校验: 引用后面的步骤, 指到第 7 行", at(7, /步骤 b 不在这一步之前/), json(r.problems));
  check("校验: 不认识的步骤 kind, 指到第 8 行", at(8, /kind 只能是/), json(r.problems));
  check("校验: 命令里写模板被拒, 指到第 9 行", at(9, /命令里不能写模板/), json(r.problems));
  const broken = r.problems.find((x) => x.file.endsWith("broken.json"));
  check("校验: JSON 语法错带行号 4", broken?.line === 4 && /JSON 写错了/.test(broken.message), json(broken));
  const good = r.defs.find((d) => d.name === "good");
  check("定义列表只含合法定义", r.defs.length === 1 && good?.title === "好的" && good.steps === 1 && good.manual === true, json(r.defs));
  const want = ["手动", "每 1 小时", "每天 09:00", "新 issue (标签 bug)", "每周一/三 18:30"];
  check("触发器中文说明", json(good?.triggers) === json(want), json(good?.triggers));
  const e = await fails(() => workflowHx(deps, "workflow/start", { cwd, name: "bad" }));
  check("有问题的定义不能启动, 报文件与行号", /定义有问题: \.hxoa\/workflows\/bad\.json:\d+/.test(e), e);
}

async function manual() {
  const cwd = project({
    "full.json": {
      name: "full",
      steps: [
        { name: "build", kind: "command", run: NODE_OK },
        { name: "review", kind: "agent", prompt: "结果是 {{steps.build.result}}, 交给 {{input.who}}" },
        { name: "confirm", kind: "ask", title: "要合并吗? 上一步说: {{steps.review.result}}", choices: ["合并", "放弃"] },
        { name: "nap", kind: "sleep", sec: 1 },
        { name: "env", kind: "command", run: "node -e \"console.log(process.env.WF_STEP_CONFIRM_RESULT)\"" },
      ],
    },
  });
  const deps = fakeDeps(tmp("wf-home-"));
  const eng = startWorkflowEngine(deps);
  const r0 = await workflowHx(deps, "workflow/start", { cwd, name: "full", input: { who: "小明" } });
  check("启动返回运行, 带步骤计划", r0.status === "running" && r0.plan.length === 5 && r0.runId, json(r0));
  const w = await reach(deps, r0.runId, "waiting");
  check("命令步骤结果是输出", w.steps[0].status === "completed" && w.steps[0].result === "42", json(w.steps[0]));
  check("Agent 步骤: 模板替换, 会话 id, 回复当结果", deps.prompts[0]?.text === "结果是 42, 交给 小明" && w.steps[1].sid === "s1" && w.steps[1].result === "完成: 结果是 42, 交给 小明", json(w.steps[1]));
  check("ask 步骤: 运行在等, 带问题", w.question?.step === "confirm" && w.question.title.includes("完成: 结果是 42") && json(w.question.choices) === json(["合并", "放弃"]), json(w.question));
  const bad = await fails(() => workflowHx(deps, "workflow/answer", { runId: r0.runId, choice: "随便" }));
  check("回答不在选项里报错", /选项只能是/.test(bad), bad);
  const t0 = Date.now();
  await workflowHx(deps, "workflow/answer", { runId: r0.runId, choice: "合并" });
  const done = await reach(deps, r0.runId, "completed");
  check("回答后跑完: sleep 真的睡了约 1 秒", Date.now() - t0 >= 900 && done.endedAt && !done.question, `${Date.now() - t0}ms`);
  check("每步 completed, attempts 1, 命令能读到之前步骤的结果", done.steps.length === 5 && done.steps.every((s) => s.status === "completed" && s.attempts === 1) && done.steps[4].result === "合并", json(done.steps));
  check("运行落盘在 workflows/runs/<runId>.json", fs.existsSync(path.join(deps.home, "workflows", "runs", `${r0.runId}.json`)));
  check("onRun 推送了运行更新", deps.events.some((e) => e.runId === r0.runId && e.status === "completed"));
  const list = await workflowHx(deps, "workflow/runs", { cwd, status: "completed" });
  check("运行列表按目录与状态筛, 带进度", list.runs.length === 1 && list.runs[0].done === 5 && list.runs[0].total === 5 && !list.runs[0].def, json(list));
  eng.stop();
}

async function failResume() {
  const cwd = project({
    "flaky.json": {
      name: "flaky",
      steps: [
        { name: "check", kind: "command", run: "node -e \"process.exit(require('fs').existsSync('ok.flag') ? 0 : 3)\"" },
        { name: "after", kind: "command", run: NODE_OK },
      ],
    },
  });
  const deps = fakeDeps(tmp("wf-home-"));
  const eng = startWorkflowEngine(deps);
  const r0 = await workflowHx(deps, "workflow/start", { cwd, name: "flaky" });
  const p = await reach(deps, r0.runId, "paused");
  check("命令失败: 运行暂停, 步骤 failed 带退出码", p.steps.length === 1 && p.steps[0].status === "failed" && /退出码 3/.test(p.steps[0].detail) && /check 失败/.test(p.detail), json(p));
  fs.writeFileSync(path.join(cwd, "ok.flag"), "1");
  await workflowHx(deps, "workflow/resume", { runId: r0.runId });
  const done = await reach(deps, r0.runId, "completed");
  check("修好后继续: 重跑失败那步 (attempts 2) 再往下", done.steps[0].attempts === 2 && done.steps[0].status === "completed" && done.steps[1].status === "completed", json(done.steps));
  const e = await fails(() => workflowHx(deps, "workflow/resume", { runId: r0.runId }));
  check("没暂停的运行不能继续", /只有暂停的运行能继续/.test(e), e);
  eng.stop();
}

async function cancel() {
  const cwd = project({ "long.json": { name: "long", steps: [{ name: "wait", kind: "sleep", sec: 30 }, { name: "never", kind: "command", run: NODE_OK }] } });
  const deps = fakeDeps(tmp("wf-home-"));
  const eng = startWorkflowEngine(deps);
  const r0 = await workflowHx(deps, "workflow/start", { cwd, name: "long" });
  await until(async () => (await runOf(deps, r0.runId)).steps[0]?.wakeAt, "开始睡");
  const t0 = Date.now();
  const c = await workflowHx(deps, "workflow/cancel", { runId: r0.runId });
  await new Promise((r) => setTimeout(r, 200));
  const after = await runOf(deps, r0.runId);
  check("取消: 运行 cancelled, 手上的步骤 failed (已取消), 没往下跑", c.status === "cancelled" && after.status === "cancelled" && after.steps.length === 1 && after.steps[0].detail === "已取消" && Date.now() - t0 < 2000, json(after));
  const e = await fails(() => workflowHx(deps, "workflow/cancel", { runId: r0.runId }));
  check("结束的运行不能再取消", /已经结束/.test(e), e);
  eng.stop();
}

async function restart() {
  const cwd = project({
    "gate.json": { name: "gate", steps: [{ name: "ok", kind: "ask", title: "继续吗", choices: ["是", "否"] }, { name: "go", kind: "command", run: NODE_OK }] },
    "nap.json": { name: "nap", steps: [{ name: "z", kind: "sleep", sec: 1 }, { name: "go", kind: "command", run: NODE_OK }] },
  });
  const home = tmp("wf-home-");
  const a = fakeDeps(home);
  const engA = startWorkflowEngine(a);
  const g = await workflowHx(a, "workflow/start", { cwd, name: "gate" });
  await reach(a, g.runId, "waiting");
  const n = await workflowHx(a, "workflow/start", { cwd, name: "nap" });
  await until(async () => (await runOf(a, n.runId)).steps[0]?.wakeAt, "开始睡");
  engA.stop();
  // 新引擎 = 探针重启 (同一个 store home)
  const b = fakeDeps(home);
  const engB = startWorkflowEngine(b);
  const w = await runOf(b, g.runId);
  check("重启后等回答的运行还在等, 问题还在", w.status === "waiting" && w.question?.step === "ok", json(w));
  await workflowHx(b, "workflow/answer", { runId: g.runId, choice: 0 });
  const done = await reach(b, g.runId, "completed");
  check("重启后回答 (按序号) 接着跑完", done.steps[0].result === "是" && done.steps[1].result === "42", json(done.steps));
  const napped = await reach(b, n.runId, "completed");
  check("重启前在睡的运行: 新引擎接着睡完往下跑, 不重算次数", napped.steps[0].attempts === 1 && napped.steps[1].status === "completed", json(napped.steps));
  engB.stop();
}

async function triggers() {
  const cwd = project({
    "hourly.json": { name: "hourly", triggers: [{ kind: "schedule", every: "1h" }], steps: [{ name: "go", kind: "command", run: NODE_OK }] },
    "daily.json": { name: "daily", triggers: [{ kind: "schedule", at: "09:00", weekdays: [1] }], steps: [{ name: "go", kind: "command", run: NODE_OK }] },
    "bugs.json": { name: "bugs", triggers: [{ kind: "issues", labels: ["bug"] }], steps: [{ name: "fix", kind: "agent", prompt: "修 #{{issue.number}}: {{issue.title}}" }] },
  });
  // 本地时间 2026-01-05 (周一) 08:00
  let clock = new Date(2026, 0, 5, 8, 0, 0).getTime();
  let issues = [{ number: 3, title: "旧的", labels: [{ name: "bug" }] }];
  const ghCalls = [];
  const deps = fakeDeps(tmp("wf-home-"), { now: () => clock, gh: async (_cwd, args) => (ghCalls.push(args), issues) });
  const eng = startWorkflowEngine(deps);
  await workflowHx(deps, "workflow/defs", { cwd });
  const runs = async (name) => (await workflowHx(deps, "workflow/runs", { cwd, workflow: name })).runs;
  await eng.tick();
  check("第一次只记基线, 不触发", (await runs()).length === 0);
  check("gh 带上标签筛选", json(ghCalls[0]?.slice(0, 2)) === json(["issue", "list"]) && ghCalls[0].join(" ").includes("--label bug"), json(ghCalls[0]));
  clock += 59 * MIN_MS;
  await eng.tick();
  check("08:59: 什么都不触发", (await runs()).length === 0);
  clock += MIN_MS + 30_000;
  issues = [...issues, { number: 4, title: "新 bug", body: "坏了", url: "u4", labels: [{ name: "bug" }] }];
  await eng.tick();
  const hourly = await runs("hourly");
  const daily = await runs("daily");
  check("09:00:30: 每小时与每天 09:00 各触发一次", hourly.length === 1 && daily.length === 1 && hourly[0].trigger === "schedule", json({ hourly, daily }));
  check("离上次问 gh 不到 5 分钟: 新 issue 还没触发", (await runs("bugs")).length === 0);
  clock += 5 * MIN_MS;
  await eng.tick();
  const bug = (await runs("bugs"))[0];
  check("新 issue 触发, 运行带 issue", bug?.subject?.number === 4 && bug.trigger === "issues" && bug.title.endsWith("#4"), json(bug));
  await reach(deps, bug.runId, "completed");
  check("issue 模板变量替换进提示", deps.prompts.some((x) => x.text === "修 #4: 新 bug"), json(deps.prompts));
  const asked = ghCalls.length;
  clock += MIN_MS;
  await eng.tick();
  check("一分钟后不重复触发, issue 不到 5 分钟不重问", (await runs()).length === 3 && ghCalls.length === asked, `${ghCalls.length}`);
  clock = new Date(2026, 0, 6, 9, 0, 30).getTime();
  await eng.tick();
  check("周二 09:00: daily 只在周一, 不触发; hourly 照触发", (await runs("daily")).length === 1 && (await runs("hourly")).length === 2);
  // 上一次没结束时, 定时到点记一条跳过
  fs.writeFileSync(path.join(cwd, ...DIR, "slow.json"), JSON.stringify({ name: "slow", triggers: [{ kind: "schedule", every: "30m" }], steps: [{ name: "q", kind: "ask", title: "?", choices: ["好"] }] }));
  await eng.tick();
  clock += 30 * MIN_MS;
  await eng.tick();
  clock += 30 * MIN_MS;
  await eng.tick();
  const slow = await runs("slow");
  check("上一次还在等时, 定时到点记为 skipped", slow.length === 2 && slow[0].status === "skipped" && slow[1].status === "waiting", json(slow.map((r) => r.status)));
  eng.stop();
}

async function main() {
  await validation();
  await manual();
  await failResume();
  await cancel();
  await restart();
  await triggers();
  const e = await fails(() => workflowHx(fakeDeps(tmp("wf-home-")), "workflow/defs", { cwd: "relative/dir" }));
  check("项目目录要是已有的绝对路径", /需要项目目录/.test(e), e);
  console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
