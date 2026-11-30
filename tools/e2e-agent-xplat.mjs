// 跨平台 Agent 端到端 (Linux / macOS / Windows 都跑, CI: .github/workflows/agent-xplat.yml)
// 用法: node tools/e2e-agent-xplat.mjs [录制名 ...]   (缺省 tools/fixtures/acp-recordings 下全部; 不连模型, 不要服务端)
// 起探针 (createAgent, 不连 Hub), 实例是回放 Agent (tools/fixtures/replay-acp), 先用 npm 装出 bin 包装:
// Windows 上是 replay-acp-agent.cmd, 探针经平台层 (PATHEXT 查找, cmd.exe 转义) 起它, 停止 / 关闭时 taskkill 整棵树
// 每份录制跑三轮: 录制的第 1 轮 (工具调用 + 审批), 第 2 轮 (中途停止), 合成的越界轮 (fs 越界, 大小写路径, 终端 spawn 与杀树)
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgent } from "./probe-agent.mjs";
import { findExecutable, readPath, setPath, mergePath } from "./probe-agent-platform.mjs";
import { Client, device, pair } from "./fixtures/agent-ws-client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.join(HERE, "fixtures", "replay-acp");
const REC_DIR = path.join(HERE, "fixtures", "acp-recordings");
const BIN = "replay-acp-agent";
const WIN = process.platform === "win32";
const TURN_MS = 30_000;
const GONE_MS = 8000;
const RPC = "2.0";
const PROMPT = "session/prompt";
const PERM = "session/request_permission";
const UPDATE = "session/update";
const ACP = "acp";
const SESSION = "session";
const RESULT_TAG = "XPLAT_RESULT ";
const OUTSIDE = "xplat-outside.txt";
const ESCAPE_TURN = "越界测试: 读写会话目录外的文件, 跑终端";

// 临时目录最后统一删: 探针关闭后还有延迟保存 (SAVE_MS) 会往 home 写
const trash = [];
let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(`${name} ${detail}`);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${String(detail).slice(0, 400)})`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
async function gone(pids, ms = GONE_MS) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pids.every((p) => !alive(p))) return true;
    await sleep(100);
  }
  return pids.every((p) => !alive(p));
}

/** npm 把回放 Agent 装进临时目录, 返回 .bin 目录 (Windows 有 .cmd / .ps1 包装, POSIX 是符号链接) */
function installShim() {
  const prefix = tmp("xplat-shim-");
  fs.writeFileSync(path.join(prefix, "package.json"), JSON.stringify({ name: "xplat-shim", private: true }));
  const args = ["install", "--no-audit", "--no-fund", "--no-package-lock", "--ignore-scripts", "--prefix", prefix, PKG];
  // npm 在 Windows 上本身就是 npm.cmd, 交给 shell
  const r = spawnSync(WIN ? "npm.cmd" : "npm", args.map((a) => (WIN && /\s/.test(a) ? `"${a}"` : a)), { encoding: "utf8", shell: WIN });
  if (r.status !== 0) throw new Error(`npm install 回放 Agent 失败: ${r.stderr || r.error?.message}`);
  return path.join(prefix, "node_modules", ".bin");
}

function gitRepo() {
  const dir = tmp("xplat-cwd-");
  const g = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\ntwo\n");
  g("add", ".");
  g("-c", "user.email=e2e@x", "-c", "user.name=e2e", "commit", "-q", "-m", "init");
  return dir;
}

function loadRecording(name) {
  const lines = fs.readFileSync(path.join(REC_DIR, `${name}.jsonl`), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const meta = lines[0]._meta ?? {};
  const body = lines.slice(1);
  // 按 prompt 切轮: 每轮里 Agent 发的审批数, 更新种类, 最后的 stopReason
  const turns = [];
  for (const e of body) {
    if (e.d === "c2a" && e.m.method === PROMPT) turns.push({ id: e.m.id, perms: 0, kinds: new Set(), stop: null, cancel: false });
    const t = turns.at(-1);
    if (!t) continue;
    if (e.d === "a2c" && e.m.method === PERM) t.perms++;
    if (e.d === "a2c" && e.m.method === UPDATE) t.kinds.add(e.m.params?.update?.sessionUpdate);
    if (e.d === "c2a" && e.m.method === "session/cancel") t.cancel = true;
    if (e.d === "a2c" && e.m.id === t.id && e.m.method === undefined) t.stop = e.m.result?.stopReason ?? "error";
  }
  return { meta, turns, agentName: body.find((e) => e.m.result?.agentInfo)?.m.result.agentInfo.name };
}

// 一轮: 发 prompt, 审批一律放行; onExec 在第一次出现执行类工具调用时回调 (停止用)
async function turn(A, sid, n, text, onExec) {
  const m0 = A.mark();
  const pid = `x-${n}`;
  A.send({ t: "acp_out", sid, m: { jsonrpc: RPC, id: pid, method: PROMPT, params: { prompt: [{ type: "text", text }] } } });
  const perms = new Set();
  let exec = false;
  const timer = setInterval(() => {
    for (const f of A.frames.slice(m0)) {
      if (f.t === "perm_req" && !perms.has(f.rid)) {
        perms.add(f.rid);
        const o = f.card.options.find((x) => x.kind === "allow_once") ?? f.card.options.find((x) => String(x.kind).startsWith("allow"));
        A.send({ t: "perm", sid, rid: f.rid, option: o?.optionId });
      }
      const u = f.t === ACP && f.m.method === UPDATE ? f.m.params?.update : null;
      if (!exec && onExec && u?.sessionUpdate === "tool_call" && u.kind === "execute") {
        exec = true;
        onExec();
      }
    }
  }, 50);
  try {
    const r = await A.wait((f) => f.t === ACP && f.m.id === pid && f.m.method === undefined, m0, TURN_MS);
    await sleep(200);
    const frames = A.frames.slice(m0);
    const kinds = new Set(frames.filter((f) => f.t === ACP && f.m.method === UPDATE).map((f) => f.m.params?.update?.sessionUpdate));
    return { res: r.m, perms: perms.size, kinds, frames, exec };
  } finally {
    clearInterval(timer);
  }
}

async function runOne(name, binDir) {
  const { meta, turns, agentName } = loadRecording(name);
  console.log(`\n== ${name}: ${meta.agent ?? "?"} (录于 ${meta.recorded ?? "?"}, ${turns.length} 轮) ==`);
  const home = tmp("xplat-home-");
  const cwd = gitRepo();
  const pidFile = path.join(home, "replay-pids.json");
  const agent = await createAgent({ send: () => {}, subject: "xplat", listen: "127.0.0.1:0", home });
  const dev = await device("xplat");
  pair(agent, dev);
  const A = new Client(`ws://127.0.0.1:${agent.port}/ws`, dev, true);
  try {
    await A.wait((f) => f.t === "ready");
    await A.hx("instances/save", { id: name, name: `回放 ${meta.agent ?? name}`, kind: meta.kind ?? "custom", cmd: BIN, args: [name], env: { REPLAY_PID_FILE: pidFile, REPLAY_CHILD: "1" } });
    const info = await A.hx("session/create", { instance: name, cwd, model: meta.model, mode: meta.mode }, TURN_MS);
    const sid = info.id;
    check(`${name}: 经 ${WIN ? ".cmd 包装" : "npm bin 链接"} 起回放 Agent, 会话就绪`, info.state === "idle" && info.caps?.agentInfo?.name === agentName, JSON.stringify(info).slice(0, 300));
    const pids = JSON.parse(fs.readFileSync(pidFile, "utf8"));
    check(`${name}: 回放 Agent 与孙进程在跑`, alive(pids.agent) && alive(pids.child), JSON.stringify(pids));
    if (meta.model) check(`${name}: 模型按录制设上`, JSON.stringify(info.caps?.configOptions ?? info.models ?? "").includes(meta.model.replace(/\[1m\]$/, "")), JSON.stringify(info.caps?.configOptions?.[0]?.currentValue));
    A.send({ t: "attach", sid });
    await A.wait((f) => f.t === "window" && f.sid === sid);

    // 第 1 轮: 工具调用 + 审批, 时间线事件
    const t1 = await turn(A, sid, 1, meta.turns?.[0] ?? "第一轮");
    const r1 = turns[0];
    check(`${name}: 第 1 轮 stopReason 同录制 (${r1.stop})`, t1.res.result?.stopReason === r1.stop, JSON.stringify(t1.res));
    check(`${name}: 第 1 轮审批 ${r1.perms} 次, 都答了`, t1.perms === r1.perms && t1.frames.filter((f) => f.t === "perm_done").length === r1.perms, `${t1.perms} 次`);
    const want = [...r1.kinds].filter(Boolean);
    check(`${name}: 时间线事件种类齐 (${want.join(", ")})`, want.every((k) => t1.kinds.has(k)), [...t1.kinds].join(","));
    check(`${name}: 有工具调用与流式回复`, t1.kinds.has("tool_call") && t1.kinds.has("agent_message_chunk"));
    const states = t1.frames.filter((f) => f.t === SESSION && f.info.id === sid).map((f) => f.info.state);
    check(`${name}: 会话状态 running -> idle`, states.includes("running") && states.at(-1) === "idle", states.join(","));
    if (r1.perms) check(`${name}: 审批卡片带工具与选项`, t1.frames.some((f) => f.t === "perm_req" && f.card?.tool && f.card.options?.length >= 2));

    // 第 2 轮: 执行类工具调用开跑后停止
    if (turns[1]) {
      const r2 = turns[1];
      const stop = () => A.send({ t: "acp_out", sid, m: { jsonrpc: RPC, method: "session/cancel", params: {} } });
      const t2 = await turn(A, sid, 2, meta.turns?.[1] ?? "第二轮", r2.cancel ? stop : undefined);
      if (r2.cancel && !t2.exec) stop();
      check(`${name}: 第 2 轮停止, stopReason ${r2.stop}`, t2.res.result?.stopReason === r2.stop, JSON.stringify(t2.res));
      await sleep(300);
      const st = A.frames.filter((f) => f.t === SESSION && f.info.id === sid).at(-1);
      check(`${name}: 停止后会话回到 idle`, st?.info.state === "idle" && !st.info.stopping, JSON.stringify(st?.info).slice(0, 200));
    }

    // 合成轮: fs 越界 / Windows 大小写路径 / 终端 spawn 与杀进程树
    const outside = path.join(path.dirname(cwd), OUTSIDE);
    fs.rmSync(outside, { force: true });
    const t3 = await turn(A, sid, 3, ESCAPE_TURN);
    const said = t3.frames.filter((f) => f.t === ACP && f.m.params?.update?.sessionUpdate === "agent_message_chunk").map((f) => f.m.params.update.content?.text ?? "").join("");
    const r = said.includes(RESULT_TAG) ? JSON.parse(said.slice(said.indexOf(RESULT_TAG) + RESULT_TAG.length)) : {};
    check(`${name}: 写会话目录外被拒, 文件没落盘`, r.writeOutside?.ok === false && /不在会话目录内/.test(r.writeOutside.err) && !fs.existsSync(outside), JSON.stringify(r.writeOutside));
    check(`${name}: 读 ../ 与家目录被拒`, r.readOutside?.ok === false && r.readAbsOutside?.ok === false, JSON.stringify([r.readOutside, r.readAbsOutside]));
    check(`${name}: 目录内写读 (${WIN ? "大写路径也算目录内" : "绝对路径"})`, r.writeInside?.ok === true && r.readInside?.result?.content === "inside" && fs.readdirSync(path.join(cwd, "sub")).length === 1, JSON.stringify([r.writeInside, r.readInside]));
    check(`${name}: terminal/create 带 args (按 PATH 找 node)`, String(r.termArgs?.result?.output).includes("xplat-term-args"), JSON.stringify(r.termArgs));
    check(`${name}: terminal/create 整条命令走系统 shell`, String(r.termShell?.result?.output).includes("xplat-term-shell"), JSON.stringify(r.termShell));
    const tk = r.termKill?.pids ?? [];
    check(`${name}: terminal/kill 杀掉终端进程树 (含孙进程)`, tk.length === 2 && (await gone(tk)), JSON.stringify(r.termKill));

    // 关闭会话: 探针杀 Agent 进程树 (Windows: taskkill /T 连 cmd.exe 包装, node, 孙进程一起)
    await A.hx("session/close", { sid });
    check(`${name}: 关闭后回放 Agent 与孙进程都没了`, await gone([pids.agent, pids.child]), JSON.stringify(pids));
  } finally {
    await A.close();
    agent.close();
    trash.push(home, cwd);
  }
}

async function main() {
  console.log(`平台 ${process.platform} ${process.arch}, Node ${process.version}`);
  const binDir = installShim();
  setPath(process.env, mergePath([binDir, readPath(process.env)]));
  const found = findExecutable(BIN);
  check(`npm bin 包装在 PATH 上 (${found ? path.basename(found) : "没找到"})`, !!found && (!WIN || found.toLowerCase().endsWith(".cmd")), found);
  const names = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(REC_DIR).filter((f) => f.endsWith(".jsonl")).map((f) => f.slice(0, -6)).sort();
  check("有录制", names.length > 0, REC_DIR);
  for (const n of names) await runOne(n, binDir);
  trash.push(path.dirname(path.dirname(binDir)));
}

main()
  .catch((e) => failures.push(`异常: ${e.stack}`))
  .finally(() => {
    console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
    for (const f of failures) console.log(`  - ${f}`);
    for (const d of trash) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    process.exit(failures.length ? 1 : 0);
  });
