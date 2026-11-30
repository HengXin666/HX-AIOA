// 跨 CLI 编排 (#192): 主会话经探针挂的 MCP 工具派另一个实例当子 Agent, 子会话可见 (parent), 结果回流给父会话
// 用法: node tools/e2e-agent-orch.mjs   (不需要服务端; 本文件带 --mock 参数时自己就是假 ACP Agent, 会去连探针挂的 MCP)
// R14: 接管子会话 (只读条的接管模式), 探针重启后父子关系 / 状态 / 结果保留, 子进程崩溃记出错并唤醒父会话
import { spawn } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const MOCK_FLAG = "--mock";
const WAKE = "[HX-AIOA 子 Agent 完成]";
const CHILD_TEXT = "child-ok";
const AGENT_A = "mocka";
const AGENT_B = "mockb";
const ACP = "acp";
const PROMPT = "session/prompt";
const WAIT_MS = 15_000;
const SLOW_MS = 800;
const VERY_SLOW_MS = 4000;
const CRASH = "崩溃退出";
const ERR_TAG = "[error]";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 假 ACP Agent ----------
function mockAgent() {
  const SID = `mock-${process.pid}`;
  let n = 0;
  let cwd = "";
  let mcp = null;
  let mcpCount = 0;
  const waiting = new Map();
  const out = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
  const say = (text) => out({ method: "session/update", params: { sessionId: SID, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
  const call = (method, params) =>
    new Promise((resolve) => {
      const id = `a${++n}`;
      waiting.set(id, resolve);
      out({ id, method, params });
    });

  // 极简 MCP 客户端: 拉起探针给的 stdio 服务
  function startMcp(spec) {
    const env = { ...process.env, ...Object.fromEntries((spec.env ?? []).map((e) => [e.name, e.value])) };
    const p = spawn(spec.command, spec.args ?? [], { env, stdio: ["pipe", "pipe", "inherit"] });
    const pend = new Map();
    let k = 0;
    readline.createInterface({ input: p.stdout }).on("line", (l) => {
      const m = JSON.parse(l);
      pend.get(m.id)?.(m);
      pend.delete(m.id);
    });
    const req = (method, params) =>
      new Promise((resolve) => {
        const id = ++k;
        pend.set(id, resolve);
        p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    return { req, kill: () => p.kill() };
  }
  const tool = async (name, args) => {
    const r = await mcp.req("tools/call", { name, arguments: args });
    if (r.result?.isError) throw new Error(r.result.content?.[0]?.text);
    return r.result.structuredContent;
  };

  async function prompt(id, p) {
    // 只看最后一块 (前面可能是开场说明 / 交接记录)
    const text = (p.prompt ?? []).at(-1)?.text ?? "";
    try {
      if (text.includes(WAKE) && text.includes(ERR_TAG)) say(`收到子错误: ${text.match(/错误: ([^\n]*)/)?.[1] ?? ""}`);
      else if (text.includes(WAKE)) say(`收到子结果: ${text.slice(text.indexOf("已写入"), text.indexOf("已写入") + 20)}`);
      else if (text.includes("派子")) {
        const init = await mcp.req("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mock" } });
        const tools = (await mcp.req("tools/list", {})).result.tools;
        const list = await tool("list_agents", {});
        const spawned = await tool("spawn_agent", { agent: AGENT_B, task: "写文件 orch.txt", title: "写文件" });
        const w = await tool("wait_agent", { ids: [spawned.id], timeoutSec: 10 });
        say(`tools=${tools.length} instr=${!!init.result.instructions} agents=${list.agents.map((a) => a.id).join(",")} child=${spawned.id} 子结果=${w.children[0].result} 状态=${w.children[0].status}`);
      } else if (text.includes("派后不等")) {
        const spawned = await tool("spawn_agent", { agent: AGENT_B, task: "慢写 slow.txt" });
        say(`已派出 ${spawned.id} ${spawned.status}`);
      } else if (text.includes("派很慢的")) {
        const spawned = await tool("spawn_agent", { agent: AGENT_B, task: "很慢写 veryslow.txt" });
        say(`已派出 ${spawned.id} ${spawned.status}`);
      } else if (text.includes("派会崩的")) {
        const spawned = await tool("spawn_agent", { agent: AGENT_B, task: CRASH });
        say(`已派出 ${spawned.id} ${spawned.status}`);
      } else if (text.startsWith("等子 ")) {
        const w = await tool("wait_agent", { ids: text.split(" ").slice(1), timeoutSec: 5 });
        say(`等到=${w.children.map((c) => `${c.id}:${c.status}:${c.result || c.err || ""}`).join("|")}`);
      } else if (text === CRASH) {
        process.exit(3);
      } else if (text.includes("派不存在")) {
        await tool("spawn_agent", { agent: "nope", task: "x" }).catch((e) => say(`报错: ${e.message}`));
      } else {
        const m = text.match(/(写文件|很慢写|慢写) (\S+)/);
        if (m) {
          if (m[1] !== "写文件") await sleep(m[1] === "慢写" ? SLOW_MS : VERY_SLOW_MS);
          await call("fs/write_text_file", { sessionId: SID, path: path.join(cwd, m[2]), content: CHILD_TEXT });
          say(`已写入 ${m[2]} mcp=${mcpCount}`);
        } else say("好");
      }
    } catch (e) {
      say(`出错 ${e.message}`);
    }
    out({ id, result: { stopReason: "end_turn" } });
  }

  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    const m = JSON.parse(line);
    if (m.method === undefined) {
      waiting.get(m.id)?.(m.result);
      return waiting.delete(m.id);
    }
    if (m.method === "initialize") return out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: "mock-orch", version: "1" } } });
    if (m.method === "session/new") {
      cwd = m.params.cwd;
      mcpCount = m.params.mcpServers?.length ?? 0;
      const spec = m.params.mcpServers?.find((s) => s.name === "hx-orch");
      if (spec) mcp = startMcp(spec);
      return out({ id: m.id, result: { sessionId: SID } });
    }
    if (m.method === PROMPT) return prompt(m.id, m.params);
    if (m.id !== undefined) out({ id: m.id, error: { code: -32601, message: `未实现: ${m.method}` } });
  });
  process.on("exit", () => mcp?.kill());
}

// ---------- 测试 ----------
let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}

async function device(name) {
  const keys = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const pub = await webcrypto.subtle.exportKey("jwk", keys.publicKey);
  const id = createHash("sha256").update(JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y })).digest("hex").slice(0, 16);
  return { id, name, pub, priv: keys.privateKey };
}

class Client {
  constructor(url, dev) {
    this.frames = [];
    this.n = 100;
    this.ws = new WebSocket(url);
    this.ws.onmessage = async (e) => {
      const data = JSON.parse(e.data);
      for (const f of Array.isArray(data) ? data : [data]) {
        if (f.t === "challenge") {
          const sig = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, dev.priv, new TextEncoder().encode(f.nonce));
          this.ws.send(JSON.stringify({ t: "hello", device: dev.id, sig: Buffer.from(sig).toString("base64url"), fg: true }));
        }
        this.frames.push(f);
      }
    };
  }
  async wait(pred, ms = WAIT_MS) {
    const end = Date.now() + ms;
    for (;;) {
      const hit = this.frames.find(pred);
      if (hit) return hit;
      if (Date.now() > end) throw new Error("等待超时");
      await sleep(30);
    }
  }
  send(f) {
    this.ws.send(JSON.stringify(f));
  }
  async hx(m, p) {
    const id = ++this.n;
    this.send({ t: "hx", id, m, p });
    const r = await this.wait((f) => f.t === "hx_res" && f.id === id);
    if (!r.ok) throw new Error(r.err);
    return r.r;
  }
  // 这个会话 Agent 说过的话 (按顺序拼起来)
  said(sid) {
    return this.frames
      .filter((f) => f.t === ACP && f.sid === sid && f.m?.params?.update?.sessionUpdate === "agent_message_chunk")
      .map((f) => f.m.params.update.content.text)
      .join("\n");
  }
  async ask(sid, text, ms = WAIT_MS) {
    const id = ++this.n;
    this.send({ t: "acp_out", sid, m: { jsonrpc: "2.0", id, method: PROMPT, params: { prompt: [{ type: "text", text }] } } });
    return this.wait((f) => f.t === ACP && f.sid === sid && f.m?.id === id && (f.m.result || f.m.error), ms);
  }
}

async function main() {
  const { createAgent } = await import("./probe-agent.mjs");
  const { history } = await import("./probe-agent-handoff.mjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ago-home-"));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "ago-cwd-"));
  const agent = await createAgent({ send: () => {}, subject: "pc", listen: "127.0.0.1:0", home, indexMergeMs: 100 });
  const dev = await device("桌面");
  agent.handle({ t: "ag_pair", pid: "p1", device: { id: dev.id, name: dev.name, pub: dev.pub } });
  const A = new Client(`ws://127.0.0.1:${agent.port}/ws`, dev);
  await A.wait((f) => f.t === "ready");
  for (const id of [AGENT_A, AGENT_B]) await A.hx("instances/save", { id, name: id === AGENT_A ? "假 Codex" : "假 Claude", kind: "custom", cmd: process.execPath, args: [SELF, MOCK_FLAG] });
  const pid = (await A.hx("session/create", { instance: AGENT_A, cwd })).id;
  A.send({ t: "attach", sid: pid });

  // 1. 派子 Agent 并等结果
  const r1 = await A.ask(pid, "派子 Agent 写个文件");
  const s1 = A.said(pid);
  check("主会话这一轮正常结束", r1.m.result?.stopReason === "end_turn", JSON.stringify(r1.m));
  check("MCP 握手带编排说明, 有 5 个工具", s1.includes("tools=5 instr=true"), s1);
  check("list_agents 列出已配置的实例", [AGENT_A, AGENT_B].every((id) => s1.match(/agents=(\S+)/)?.[1].split(",").includes(id)), s1);
  check("wait_agent 取回子 Agent 的最后回答", s1.includes("子结果=已写入 orch.txt") && s1.includes("状态=done"), s1);
  check("子 Agent 没挂编排工具 (不再往下派)", s1.includes("mcp=0"), s1);
  check("子 Agent 在同一目录写了文件", fs.readFileSync(path.join(cwd, "orch.txt"), "utf8") === CHILD_TEXT);
  const kidId = s1.match(/child=(s\w+)/)?.[1];
  const kidInfo = A.frames.filter((f) => f.t === "session" && f.info.id === kidId).at(-1)?.info;
  check("子会话广播给网页, 带 parent 指向主会话", kidInfo?.parent?.sid === pid && kidInfo.agent === "假 Claude", JSON.stringify(kidInfo));
  const ls = await A.hx("orch/list", { sid: pid });
  check("orch/list 列出子会话与结果", ls.children.length === 1 && ls.children[0].status === "done" && ls.children[0].result.includes("已写入"), JSON.stringify(ls));
  const lk = await A.hx("orch/list", { sid: kidId });
  check("orch/list 对子会话给出父会话", lk.parent?.sid === pid);

  // 2. 派了不等: 子 Agent 完成后结果作为一条消息唤醒主会话
  await A.ask(pid, "派后不等");
  check("不等时立刻返回 running", A.said(pid).includes("running"), A.said(pid));
  await A.wait((f) => f.t === ACP && f.sid === pid && f.m?.params?.update?.content?.text?.startsWith("收到子结果")).catch(() => null);
  const s2 = A.said(pid);
  check("子 Agent 完成后主会话被唤醒并收到结果", s2.includes("收到子结果: 已写入 slow.txt"), s2.slice(-200));
  const wakeOut = A.frames.find((f) => f.t === ACP && f.sid === pid && f.m?.method === PROMPT && f.m.params.prompt.some((b) => b._meta?.hxOrch));
  check("唤醒消息带 _meta.hxOrch (网页认得不是用户打的)", !!wakeOut);
  const s = agent._ctx.sess(pid);
  const h = history(s.log.read(0, s.log.size), Infinity).text;
  check("换 Agent 时交接记录标成子 Agent 结果", h.includes("[子 Agent 结果]"), h.slice(0, 200));
  await sleep(300);
  const before = A.frames.filter((f) => f.t === ACP && f.sid === pid && f.m?.method === PROMPT).length;
  await sleep(500);
  check("结果只交回一次", A.frames.filter((f) => f.t === ACP && f.sid === pid && f.m?.method === PROMPT).length === before);

  // 3. 派不存在的 Agent: 工具报错, Agent 看得到原因
  await A.ask(pid, "派不存在的");
  check("派不存在的实例报错", A.said(pid).includes("报错: 出错: 没有这个 Agent 实例: nope"), A.said(pid).slice(-120));

  // 4. 只读条: 子会话的 orch/list 带父会话与自己的状态; 接管后用户直接在子会话发消息, 结果照样交回父会话
  const self = await A.hx("orch/list", { sid: kidId });
  check("子会话 orch/list 带 self (状态与结果)", self.parent?.sid === pid && self.self?.id === kidId && self.self.status === "done" && self.self.result?.includes("已写入"), JSON.stringify(self));
  A.send({ t: "attach", sid: kidId });
  const rt = await A.ask(kidId, "写文件 take.txt");
  check("接管: 用户在子会话发的消息照常执行", rt.m.result?.stopReason === "end_turn" && fs.existsSync(path.join(cwd, "take.txt")));
  await sleep(500);
  // 用户自己接管说的话不唤醒父会话 (结果已交回过), 最新结果在 orch/list / wait_agent 里
  check("接管后不打扰父会话", !A.said(pid).includes("take.txt"), A.said(pid).slice(-160));
  check("接管后 orch/list 的结果是最新一轮", (await A.hx("orch/list", { sid: pid })).children.find((k) => k.id === kidId)?.result?.includes("已写入 take.txt"));

  // 5. 探针重启: 一个子 Agent 已完成, 一个正在跑 (重启时被中断)
  await A.ask(pid, "派很慢的");
  const slowId = A.said(pid).match(/已派出 (s\w+) running/g)?.at(-1)?.split(" ")[1];
  check("派出了一个慢的子 Agent", !!slowId, A.said(pid).slice(-120));
  await sleep(300);
  agent.close();
  A.ws.close();
  const agent2 = await createAgent({ send: () => {}, subject: "pc", listen: "127.0.0.1:0", home, indexMergeMs: 100 });
  const B = new Client(`ws://127.0.0.1:${agent2.port}/ws`, dev);
  await B.wait((f) => f.t === "ready");
  const ready = B.frames.find((f) => f.t === "ready");
  const kid2 = ready.sessions.find((x) => x.id === kidId);
  check("重启后子会话仍挂在父会话下 (info.parent)", kid2?.parent?.sid === pid && !("orchKid" in kid2), JSON.stringify(kid2));
  const ls2 = await B.hx("orch/list", { sid: pid });
  const done2 = ls2.children.find((k) => k.id === kidId);
  const slow2 = ls2.children.find((k) => k.id === slowId);
  check("重启后 orch/list 保留完成的子 Agent 与结果", done2?.status === "done" && done2.result?.includes("已写入 take.txt"), JSON.stringify(done2));
  check("重启时在跑的子 Agent 记为出错 (探针重启)", slow2?.status === "error" && slow2.err?.includes("探针重启"), JSON.stringify(slow2));
  check("重启后子会话 orch/list 仍有 parent 与 self", (await B.hx("orch/list", { sid: kidId })).self?.status === "done");
  await B.hx("session/resume", { sid: pid });
  B.send({ t: "attach", sid: pid });
  await B.ask(pid, `等子 ${kidId} ${slowId}`);
  const w2 = B.said(pid);
  check("重启后 wait_agent 照常取回结果", w2.includes(`${kidId}:done:已写入 take.txt`) && w2.includes(`${slowId}:error:探针重启`), w2.slice(-240));

  // 6. 子进程崩溃: 子 Agent 记出错, 父会话被唤醒并收到错误
  await B.ask(pid, "派会崩的");
  const crashId = B.said(pid).match(/已派出 (s\w+) running/)?.[1];
  await B.wait((f) => f.t === ACP && f.sid === pid && f.m?.params?.update?.content?.text?.startsWith("收到子错误")).catch(() => null);
  const s6 = B.said(pid);
  check("子进程崩溃后父会话被唤醒并收到错误", s6.includes("收到子错误: 子 Agent 进程意外退出"), s6.slice(-200));
  const ls6 = await B.hx("orch/list", { sid: pid });
  const crash = ls6.children.find((k) => k.id === crashId);
  check("崩溃的子 Agent 标成出错", crash?.status === "error" && crash.err?.includes("意外退出"), JSON.stringify(crash));
  const crashInfo = B.frames.filter((f) => f.t === "session" && f.info.id === crashId).at(-1)?.info;
  check("崩溃的子会话状态为出错", crashInfo?.state === "error", JSON.stringify(crashInfo));

  agent2.close();
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(cwd, { recursive: true, force: true });
  console.log(`\n${passed} 通过, ${failures.length} 失败${failures.length ? `: ${failures.join(", ")}` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

// ---------- 真机 (--real): Codex 主会话派 Claude Code 子 Agent 写文件, 结果回到 Codex ----------
// 用法: node tools/e2e-agent-orch.mjs --real   (用本机已配置的实例, 只用免费模型; 目录 AIOA_E2E_CWD, 缺省 /tmp/aux-repo)
const REAL_FLAG = "--real";
const REAL_MS = 420_000;
const FREE = "numes-ai/deepseek/deepseek-v4.1-flash:free";
const REAL_DEFAULTS = { codex: { model: FREE, mode: "agent-full-access" }, claude: { model: `${FREE}[1m]`, mode: "bypassPermissions" } };

async function real() {
  const { createAgent } = await import("./probe-agent.mjs");
  const { agentHome } = await import("./probe-agent-store.mjs");
  const cwd = process.env.AIOA_E2E_CWD || path.join(os.tmpdir(), "aux-repo");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ago-real-"));
  const insts = JSON.parse(fs.readFileSync(path.join(agentHome(), "instances.json"), "utf8")).map((i) => ({ ...i, ...(REAL_DEFAULTS[i.id] ?? {}) }));
  fs.writeFileSync(path.join(home, "instances.json"), JSON.stringify(insts));
  for (const f of ["instance-opts.json"]) fs.existsSync(path.join(agentHome(), f)) && fs.copyFileSync(path.join(agentHome(), f), path.join(home, f));
  const target = path.join(cwd, "orch-real.txt");
  fs.rmSync(target, { force: true });
  const agent = await createAgent({ send: () => {}, subject: "pc", listen: "127.0.0.1:0", home });
  const dev = await device("桌面");
  agent.handle({ t: "ag_pair", pid: "p1", device: { id: dev.id, name: dev.name, pub: dev.pub } });
  const A = new Client(`ws://127.0.0.1:${agent.port}/ws`, dev);
  await A.wait((f) => f.t === "ready");
  // 自动批准所有审批 (主会话和子会话都附着)
  const approved = new Set();
  const timer = setInterval(() => {
    for (const f of A.frames) {
      if (f.t === "session" && f.info.parent && !approved.has(`a${f.info.id}`)) (approved.add(`a${f.info.id}`), A.send({ t: "attach", sid: f.info.id }));
      if (f.t !== "perm_req" || approved.has(f.rid)) continue;
      approved.add(f.rid);
      const opt = f.card.options.find((o) => o.kind?.startsWith("allow")) ?? f.card.options[0];
      A.send({ t: "perm", sid: f.sid, rid: f.rid, option: opt?.optionId ?? null });
    }
  }, 200);
  const pid = (await A.hx("session/create", { instance: "codex", cwd })).id;
  A.send({ t: "attach", sid: pid });
  const ask = "用 hx-orch 的 spawn_agent 派 agent=claude 的子 Agent, task 是: 在当前目录新建文件 orch-real.txt, 内容只有一行 hello-from-claude, 完成后回复 已写好。然后用 wait_agent 等它做完 (没完就继续等), 最后用一句话告诉我子 Agent 交回的结果。你自己不要写这个文件。";
  const r = await A.ask(pid, ask, REAL_MS).catch(() => null);
  // 子 Agent 晚于这一轮完成时结果会唤醒 Codex 再说一轮, 留点时间
  await sleep(5000);
  const kid = A.frames.filter((f) => f.t === "session" && f.info.parent?.sid === pid).at(-1)?.info;
  const calls = A.frames.filter((f) => f.t === ACP && f.sid === pid && f.m?.params?.update?.sessionUpdate === "tool_call").map((f) => f.m.params.update.title);
  check("Codex 这一轮结束", !!r?.m?.result, JSON.stringify(r?.m ?? "超时"));
  check("Codex 调了编排工具", calls.some((t) => /spawn_agent/.test(t ?? "")), JSON.stringify(calls));
  check("派出了 Claude Code 子会话 (parent 指向 Codex 会话)", kid?.instance === "claude", JSON.stringify(kid));
  check("子 Agent 写了文件", fs.existsSync(target) && fs.readFileSync(target, "utf8").includes("hello-from-claude"));
  const said = A.said(pid);
  check("子 Agent 的结果回到 Codex", /已写好|hello-from-claude|orch-real/.test(said), said.slice(-300));
  console.log(`Codex 最后说: ${said.slice(-300)}\n子会话: ${kid?.id} ${kid?.agent} ${kid?.state} ${kid?.err ?? ""}\n子会话说: ${kid ? A.said(kid.id).slice(-200) : ""}`);
  clearInterval(timer);
  agent.close();
  fs.rmSync(target, { force: true });
  fs.rmSync(home, { recursive: true, force: true });
  console.log(`\n${passed} 通过, ${failures.length} 失败${failures.length ? `: ${failures.join(", ")}` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv.includes(MOCK_FLAG)) mockAgent();
else
  (process.argv.includes(REAL_FLAG) ? real() : main()).catch((e) => {
    console.error(e);
    process.exit(1);
  });
