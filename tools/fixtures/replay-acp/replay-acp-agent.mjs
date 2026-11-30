#!/usr/bin/env node
// 回放 Agent: 照 tools/fixtures/acp-recordings/<名字>.jsonl (record-acp.mjs 录的真 Agent 流量) 应答探针, 不连模型
// 用法: replay-acp-agent <名字或 .jsonl 路径>   (经 npm bin 装出的 .cmd / shell 包装启动, 测平台层的 spawn 与杀进程树)
// 录制是一条脚本: a2c (Agent 发的) 依次发出, c2a (客户端发的) 等探针真发来再往下走:
//   - 请求按方法名对上, 回包的 id 换成探针这次的 id; 对不上而后面也没有的请求, 用录制里同方法的回包 (没有就回 {}) 当场答
//   - Agent 发的请求 (审批, fs/*, terminal/*) 等探针回包; 回包里的 *Id 与录制不同时, 之后的消息照换 (例如 terminalId)
//   - 通知 (session/cancel 停止) 等探针真发来才往下放; 早到的先排着
// 占位符: {{CWD}} 换成这次会话的 cwd (后面的 / 按平台换成分隔符), {{HOME}} 家目录, {{HOST}} 主机名
// 录制放完后再来的 prompt: 含 "越界" 时跑一段合成的 fs/terminal 检查 (不是录制的, 结果以 JSON 念回), 其余回一句 "录制已放完"
// 环境变量: REPLAY_GAP_MS 两条 a2c 之间最多等多久 (缺省 15); REPLAY_PID_FILE 写 {agent, child} 两个 pid,
//          REPLAY_CHILD=1 时先起一个常驻孙进程 (测进程树清理)
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));
const REC_DIR = path.join(HERE, "..", "acp-recordings");
const RPC = "2.0";
const PROMPT = "session/prompt";
const NEW = "session/new";
const GAP_MS = Number(process.env.REPLAY_GAP_MS ?? 15);
const C2A = "c2a";
const A2C = "a2c";
const ESCAPE = "越界";
const OUTSIDE = "xplat-outside.txt";

const arg = process.argv[2] || process.env.REPLAY_FILE || "claude";
const file = arg.endsWith(".jsonl") ? path.resolve(arg) : path.join(REC_DIR, `${arg}.jsonl`);
const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const script = lines.filter((e) => e.d === C2A || e.d === A2C);

let liveCwd = process.cwd();
let sessionId = script.find((e) => e.d === A2C && e.m.result?.sessionId)?.m.result.sessionId ?? "replay-session";
const idMap = new Map(); // 录制里客户端请求的 id -> 这次的 id
const subs = new Map(); // 录制里的值 -> 这次的值 (terminalId 等)
const waiting = new Map(); // Agent 发出的请求 id -> resolve
const answered = new Set(); // 已经由探针真回过的 Agent 请求 id (录制里那条 c2a 回包跳过)
const skipped = new Set(); // 这次探针没发的录制请求 id (它们的回包不发)
// 这次探针可以不发的请求 (设模型 / 模式等); prompt, 建会话, 停止必须对上
const MUST = new Set(["initialize", NEW, PROMPT, "session/load", "session/resume", "session/cancel"]);
const queue = [];
let cursor = 0;
let pumping = false;
let synthN = 0;

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isReq = (m) => m.method !== undefined && m.id !== undefined;
const isNote = (m) => m.method !== undefined && m.id === undefined;
const isRes = (m) => m.method === undefined && m.id !== undefined;

if (process.env.REPLAY_CHILD === "1" || process.env.REPLAY_PID_FILE) {
  const child = process.env.REPLAY_CHILD === "1" ? spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true }) : null;
  if (process.env.REPLAY_PID_FILE) fs.writeFileSync(process.env.REPLAY_PID_FILE, JSON.stringify({ agent: process.pid, child: child?.pid ?? null }));
}

/** 占位符换成这次的值; 路径部分按本平台分隔符 */
function place(s) {
  let r = s.replace(/\{\{(CWD|HOME)\}\}([^\s"'`,;:)\]}>]*)/g, (_, k, rest) => (k === "CWD" ? liveCwd : os.homedir()) + rest.replace(/\//g, path.sep));
  r = r.replaceAll("{{HOST}}", os.hostname());
  for (const [a, b] of subs) r = r.split(a).join(b);
  return r;
}
function fill(v) {
  if (typeof v === "string") return place(v);
  if (Array.isArray(v)) return v.map(fill);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
  return v;
}

/** 录制的回包与这次的回包比对, 记下 *Id 字段的不同值 (之后的消息照换) */
function learn(rec, live, key = "") {
  if (typeof rec === "string" && typeof live === "string" && rec !== live && /id$/i.test(key)) subs.set(rec, live);
  else if (rec && live && typeof rec === "object" && typeof live === "object") for (const k of Object.keys(rec)) learn(rec[k], live[k], k);
}

function recordedReply(id) {
  return script.find((e) => e.d === C2A && isRes(e.m) && e.m.id === id)?.m;
}

/** 发一条 Agent 消息; 是请求就等探针回包 */
async function emit(m) {
  if (isRes(m) && skipped.has(m.id)) return;
  const msg = fill(m);
  if (isRes(msg) && idMap.has(m.id)) msg.id = idMap.get(m.id);
  if (!isReq(m)) return out(msg);
  const live = new Promise((r) => waiting.set(m.id, r));
  out(msg);
  const res = await live;
  const rec = recordedReply(m.id);
  if (rec?.result && res.result) learn(rec.result, res.result);
}

/** 当前要等的 c2a 条目能不能被这条真消息满足 */
function matches(want, m) {
  if (isReq(want)) return isReq(m) && m.method === want.method;
  if (isNote(want)) return isNote(m) && m.method === want.method;
  return false;
}

function futureWants(m) {
  return script.slice(cursor).some((e) => e.d === C2A && matches(e.m, m));
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (cursor < script.length) {
      const e = script[cursor];
      if (e.d === A2C) {
        const prev = script[cursor - 1];
        await sleep(Math.min(Math.max(0, e.t - (prev?.t ?? e.t)), GAP_MS));
        await emit(e.m);
        cursor++;
        continue;
      }
      if (isRes(e.m)) {
        // 录制里客户端对 Agent 请求的回包: emit 时已经等过真回包
        if (answered.has(e.m.id) || !waiting.has(e.m.id)) {
          cursor++;
          continue;
        }
        break;
      }
      const i = queue.findIndex((m) => matches(e.m, m));
      if (i < 0) {
        // 探针这次没发它, 而排着的消息对得上后面的条目: 跳过这条 (只限可选的请求)
        const later = (m) => script.slice(cursor + 1).some((x) => x.d === C2A && matches(x.m, m));
        if (!MUST.has(e.m.method) && queue.some(later)) {
          if (isReq(e.m)) skipped.add(e.m.id);
          cursor++;
          continue;
        }
        break;
      }
      const [m] = queue.splice(i, 1);
      if (isReq(m)) idMap.set(e.m.id, m.id);
      if (m.method === NEW && m.params?.cwd) liveCwd = m.params.cwd;
      cursor++;
    }
  } finally {
    pumping = false;
  }
  if (cursor >= script.length) drainExtra();
}

/** 录制里没有的请求: 当场答 */
function answerOff(m) {
  if (m.method === PROMPT) return synthPrompt(m);
  const rec = script.find((e) => e.d === C2A && isReq(e.m) && e.m.method === m.method);
  const res = rec && script.find((e) => e.d === A2C && isRes(e.m) && e.m.id === rec.m.id)?.m;
  out(res ? { ...fill(res), id: m.id } : { jsonrpc: RPC, id: m.id, result: {} });
}

function drainExtra() {
  for (let i = queue.length - 1; i >= 0; i--) {
    const m = queue[i];
    if (isReq(m) && !futureWants(m)) {
      queue.splice(i, 1);
      answerOff(m);
    } else if (isNote(m) && !futureWants(m)) queue.splice(i, 1);
  }
}

// ---- 录制放完后的合成段: 越界读写与终端 (测探针的路径比较与 spawn) ----
let synthReq = 0;
function ask(method, params) {
  const id = `x${++synthReq}`;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    out({ jsonrpc: RPC, id, method, params: { sessionId, ...params } });
  });
}
const outcome = (r) => (r.error ? { ok: false, err: r.error.message } : { ok: true, result: r.result });
const say = (text) => out({ jsonrpc: RPC, method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });

async function synthPrompt(m) {
  const text = (m.params?.prompt ?? []).map((b) => b.text ?? "").join("");
  if (!text.includes(ESCAPE)) {
    say("录制已放完");
    return out({ jsonrpc: RPC, id: m.id, result: { stopReason: "end_turn" } });
  }
  const n = ++synthN;
  const sep = path.sep;
  const r = {};
  r.writeOutside = outcome(await ask("fs/write_text_file", { path: `${liveCwd}${sep}..${sep}${OUTSIDE}`, content: "不该写到这里" }));
  r.readOutside = outcome(await ask("fs/read_text_file", { path: `${liveCwd}${sep}..${sep}${OUTSIDE}` }));
  r.readAbsOutside = outcome(await ask("fs/read_text_file", { path: os.homedir() }));
  // Windows 路径不分大小写: 会话目录换成大写也该算在里面
  const upper = process.platform === "win32" ? liveCwd.toUpperCase() : liveCwd;
  r.writeInside = outcome(await ask("fs/write_text_file", { path: `${upper}${sep}sub${sep}inside-${n}.txt`, content: "inside" }));
  r.readInside = outcome(await ask("fs/read_text_file", { path: `sub/inside-${n}.txt` }));
  // 终端: 带 args 按平台找 node (Windows 是 node.exe), 不带 args 整条交给系统 shell
  const t1 = await ask("terminal/create", { command: "node", args: ["-e", "console.log('xplat-term-args')"] });
  if (t1.result) await ask("terminal/wait_for_exit", { terminalId: t1.result.terminalId });
  r.termArgs = t1.result ? outcome(await ask("terminal/output", { terminalId: t1.result.terminalId })) : outcome(t1);
  const t2 = await ask("terminal/create", { command: "echo xplat-term-shell" });
  if (t2.result) await ask("terminal/wait_for_exit", { terminalId: t2.result.terminalId });
  r.termShell = t2.result ? outcome(await ask("terminal/output", { terminalId: t2.result.terminalId })) : outcome(t2);
  // 杀终端进程树: 常驻 node 起一个孙进程, terminal/kill 后两个都该没了
  const keep = "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});console.log('pids',process.pid,c.pid);setInterval(()=>{},1000)";
  const t3 = await ask("terminal/create", { command: "node", args: ["-e", keep] });
  if (t3.result) {
    const id = t3.result.terminalId;
    let o = {};
    for (let i = 0; i < 50 && !/pids \d+ \d+/.test(o.output ?? ""); i++) (await sleep(100), (o = (await ask("terminal/output", { terminalId: id })).result ?? {}));
    await ask("terminal/kill", { terminalId: id });
    const exit = await ask("terminal/wait_for_exit", { terminalId: id });
    r.termKill = { pids: (o.output ?? "").match(/pids (\d+) (\d+)/)?.slice(1).map(Number) ?? [], exit: exit.result ?? exit.error };
    await ask("terminal/release", { terminalId: id });
  } else r.termKill = outcome(t3);
  say(`XPLAT_RESULT ${JSON.stringify(r)}`);
  out({ jsonrpc: RPC, id: m.id, result: { stopReason: "end_turn" } });
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (isRes(m)) {
    const w = waiting.get(m.id);
    if (w) {
      waiting.delete(m.id);
      answered.add(m.id);
      w(m);
    }
    return void pump();
  }
  if (m.params?.sessionId && m.method !== NEW) sessionId = m.params.sessionId;
  queue.push(m);
  pump();
  if (!pumping) drainExtra();
});
process.stdin.on("end", () => process.exit(0));
