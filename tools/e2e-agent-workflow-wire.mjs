// 工作流接进探针 (#221): 假的探针 ctx (会话, orch, toAll), 看 agent 步骤用真会话的一轮结果, 运行帧推给网页
// 用法: node tools/e2e-agent-workflow-wire.mjs   (不需要服务端与网络)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { wireWorkflow } from "./probe-agent-workflow-wire.mjs";

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const json = (x) => JSON.stringify(x);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`等不到: ${what}`);
    await sleep(20);
  }
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfw-home-"));
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "wfw-proj-"));
fs.mkdirSync(path.join(cwd, ".hxoa", "workflows"), { recursive: true });
const def = (name, steps) => fs.writeFileSync(path.join(cwd, ".hxoa", "workflows", `${name}.json`), json({ name, triggers: [{ kind: "manual" }], steps }));
def("talk", [
  { name: "hi", kind: "command", run: "echo 你好" },
  { name: "ask", kind: "agent", prompt: "上一步: {{steps.hi.result}}" },
]);
def("crash", [{ name: "boom", kind: "agent", prompt: "崩" }]);

// 假会话: send 记下内容, 稍后按 replies 回一轮 (或进程退出)
const frames = [];
const sent = [];
const sessions = new Map();
let mode = "reply";
const orch = { turnEnd() {}, exited() {} };
const ctx = {
  store: { home, instances: [{ id: "fake" }] },
  sessions,
  orch,
  toAll: (f) => frames.push(f),
  sess: (sid) => sessions.get(sid),
  resume: async () => {},
  async createSession(p) {
    const id = `s${sessions.size + 1}`;
    const s = {
      id,
      info: { id, cwd: p.cwd, title: p.title, instance: p.instance },
      turn: null,
      live: () => true,
      startCancel() {},
      send(blocks) {
        sent.push({ sid: id, text: blocks[0].text, instance: p.instance });
        s.turn = {};
        setTimeout(() => {
          s.turn = null;
          if (mode === "exit") ctx.orch.exited(s, "被杀");
          else ctx.orch.turnEnd(s, { last: `  收到 (${id})  ` });
        }, 30);
      },
    };
    sessions.set(id, s);
    return { id };
  },
};

const wf = wireWorkflow(ctx);
try {
  const defs = await wf.hx("workflow/defs", { cwd });
  check("经 hx 读到项目里的定义", defs.defs.length === 2 && !defs.problems.length, json(defs));
  const started = await wf.hx("workflow/start", { cwd, name: "talk" });
  const done = await until(async () => {
    const r = await wf.hx("workflow/run", { runId: started.runId ?? started.id });
    return r.status === "completed" ? r : null;
  }, "talk 完成");
  check("agent 步骤用会话这一轮的最后回复", done.steps[1]?.result === "收到 (s1)", json(done.steps));
  check("提示词里套进上一步的命令输出", /上一步: 你好/.test(sent[0]?.text ?? ""), json(sent));
  check("没写 instance 用第一个实例", sent[0]?.instance === "fake", json(sent));
  check("运行变化推 workflow 帧给网页", frames.some((f) => f.t === "workflow" && f.run?.status === "completed"), json(frames.map((f) => f.run?.status)));
  mode = "exit";
  const s2 = await wf.hx("workflow/start", { cwd, name: "crash" });
  const paused = await until(async () => {
    const r = await wf.hx("workflow/run", { runId: s2.runId ?? s2.id });
    return r.status === "paused" ? r : null;
  }, "crash 暂停");
  check("Agent 进程退出: 这一步失败, 运行暂停并带原因", /Agent 进程退出了: 被杀/.test(paused.steps[0]?.detail ?? ""), json(paused.steps));
} catch (e) {
  check("没有异常", false, e.stack);
} finally {
  wf.stop();
}
console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
process.exit(failures.length ? 1 : 0);
