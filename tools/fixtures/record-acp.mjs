// 录制真 Agent 的 ACP 流量, 给回放 Agent (tools/fixtures/replay-acp/replay-acp-agent.mjs) 用
// 用法 (在装了 Agent 的 Linux 上, 只用免费模型, cwd 用一次性仓库):
//   node tools/fixtures/record-acp.mjs run claude --model 'numes-ai/deepseek/deepseek-v4.1-flash:free[1m]'
//   node tools/fixtures/record-acp.mjs run codex  --model numes-ai/deepseek/deepseek-v4.1-flash:free
// --mode <模式 id>: 录审批要用要求审批的模式 (Claude 用 default, Codex 用 read-only 或 auto)
// 实例取本机探针的 instances.json (同 id), 由 "tee" 子命令夹在探针与真 Agent 之间逐行记下双向 JSON-RPC,
// 跑完脱敏写到 tools/fixtures/acp-recordings/<id>.jsonl (密钥, 令牌, 邮箱遮掉; 会话目录 / 家目录 / 主机名换成占位符)
// 其他子命令: tee <raw> -- <cmd> [args...]   sanitize <raw> <out> <cwd>
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { spawnProc, childEnv, killTree } from "../probe-agent-platform.mjs";
import { Client, device, pair } from "./agent-ws-client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const OUT_DIR = path.join(HERE, "acp-recordings");
export const C2A = "c2a";
export const A2C = "a2c";
export const PH = { cwd: "{{CWD}}", repo: "{{REPO}}", home: "{{HOME}}", host: "{{HOST}}", user: "{{USER}}" };
const REPO = path.resolve(HERE, "..", "..");
const RPC = "2.0";
const PROMPT = "session/prompt";
const TURN_MS = 240_000;
const CANCEL_AFTER_MS = 4000;
const MASK = "[已遮蔽]";
// 第一轮: 读文件, 写文件, 跑命令 (各触发工具调用与审批); 第二轮: 跑一条长命令, 中途停止
const TURN1 = "按顺序做三件事, 不要提问: 1) 读取 a.txt; 2) 新建 notes.txt, 内容是一行 hello xplat; 3) 运行命令 ls 列出当前目录。做完用一句话汇报。";
const TURN2 = "用 shell 运行命令 node -e \"setTimeout(() => console.log('done'), 30000)\" , 等它跑完再回复。";

// ---- tee: 夹在探针和真 Agent 之间, 逐行原样转发并记录 ----
function tee(raw, cmd, args) {
  const t0 = Date.now();
  // 同步追加: 探针整组 SIGTERM 时不丢最后几行
  const rec = (d, line) => {
    try {
      fs.appendFileSync(raw, `${JSON.stringify({ d, t: Date.now() - t0, m: JSON.parse(line) })}\n`);
    } catch {}
  };
  const child = spawnProc(cmd, args, { env: childEnv({}, cmd), stdio: ["pipe", "pipe", "inherit"], group: true });
  readline.createInterface({ input: process.stdin }).on("line", (l) => (rec(C2A, l), child.stdin.write(`${l}\n`)));
  readline.createInterface({ input: child.stdout }).on("line", (l) => (rec(A2C, l), process.stdout.write(`${l}\n`)));
  process.stdin.on("end", () => child.stdin.end());
  const stop = () => (killTree(child), process.exit(0));
  process.on("SIGTERM", stop);
  child.on("exit", (code) => process.exit(code ?? 0));
}

// ---- 脱敏 ----
const SECRET_KEY = /(api[-_]?key|token|secret|password|passwd|authorization|cookie|credential)/i;
const SECRET_RES = [
  [/\bBearer\s+[A-Za-z0-9._\-+=/]+/gi, `Bearer ${MASK}`],
  [/\b(?:sk-[A-Za-z0-9][A-Za-z0-9_-]{7,}|ghp_[A-Za-z0-9]+|gh[osu]_[A-Za-z0-9]+|hx_[a-f0-9]{16,}|xox[a-zA-Z]-[A-Za-z0-9-]+)\b/g, MASK],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "user@example.com"],
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 一串文字里的会话目录 / 家目录 / 主机名 / 用户名换成占位符, 遮掉令牌 */
export function scrubText(s, ctx) {
  let r = s;
  for (const [from, to] of ctx.pairs) r = r.split(from).join(to);
  if (ctx.user) r = r.replace(new RegExp(`(?<=[/\\\\])${esc(ctx.user)}(?=[/\\\\])`, "g"), PH.user);
  for (const [re, to] of SECRET_RES) r = r.replace(re, to);
  return r;
}

export function scrub(v, ctx, key = "") {
  if (typeof v === "string") return SECRET_KEY.test(key) && v.length >= 8 ? MASK : scrubText(v, ctx);
  if (Array.isArray(v)) return v.map((x) => scrub(x, ctx));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x, ctx, k)]));
  return v;
}

export function scrubCtx(cwd) {
  const home = os.homedir();
  const real = fs.existsSync(cwd) ? fs.realpathSync(cwd) : cwd;
  // 长的先换: 会话目录通常在家目录或 /tmp 下
  const pairs = [[real, PH.cwd], [cwd, PH.cwd], [REPO, PH.repo], [home, PH.home], [os.hostname(), PH.host]].filter(([a]) => a && a.length > 2);
  pairs.sort((a, b) => b[0].length - a[0].length);
  return { pairs, user: os.userInfo().username };
}

function sanitize(raw, out, cwd, meta) {
  const ctx = scrubCtx(cwd);
  const lines = fs.readFileSync(raw, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const body = lines.map((e) => JSON.stringify({ d: e.d, t: e.t, m: scrub(e.m, ctx) }));
  fs.writeFileSync(out, `${[JSON.stringify({ _meta: { ...meta, lines: body.length } }), ...body].join("\n")}\n`);
  return body.length;
}

// ---- run: 起探针, 实例套上 tee, 跑两轮典型会话 ----
async function run(id, model, cwdArg, mode) {
  const { createAgent } = await import("../probe-agent.mjs");
  const { agentHome } = await import("../probe-agent-store.mjs");
  const inst = JSON.parse(fs.readFileSync(path.join(agentHome(), "instances.json"), "utf8")).find((x) => x.id === id);
  if (!inst) throw new Error(`本机探针没有实例 ${id}`);
  const cwd = cwdArg ?? `/tmp/aux-repo-xplat-${id}`;
  fs.rmSync(cwd, { recursive: true, force: true });
  fs.mkdirSync(cwd, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd, stdio: "ignore" });
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(cwd, "a.txt"), "one\ntwo\n");
  g("add", ".");
  g("-c", "user.email=rec@x", "-c", "user.name=rec", "commit", "-q", "-m", "init");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "acp-rec-home-"));
  const raw = path.join(home, "raw.jsonl");
  const agent = await createAgent({ send: () => {}, subject: "rec", listen: "127.0.0.1:0", home });
  const dev = await device("录制");
  pair(agent, dev);
  const A = new Client(`ws://127.0.0.1:${agent.port}/ws`, dev, true);
  await A.wait((f) => f.t === "ready");
  await A.hx("instances/save", { id: "rec", name: inst.name, kind: inst.kind, cmd: process.execPath, args: [SELF, "tee", raw, "--", inst.cmd, ...(inst.args ?? [])], env: inst.env });
  // mode default: 每次改动都要审批 (Claude 缺省可能是 auto, 录不到审批)
  const info = await A.hx("session/create", { instance: "rec", cwd, model, mode }, TURN_MS);
  const sid = info.id;
  A.send({ t: "attach", sid });
  await A.wait((f) => f.t === "window" && f.sid === sid);
  const allow = (f) => {
    const o = f.card?.options?.find((x) => x.kind === "allow_once") ?? f.card?.options?.find((x) => String(x.kind).startsWith("allow"));
    A.send({ t: "perm", sid, rid: f.rid, option: o?.optionId ?? "allow" });
  };
  // onTool: 第一次出现执行类工具调用时 (第二轮用它定停止的时机)
  const turn = async (n, text, onTool) => {
    const m0 = A.mark();
    // id 用字符串: Agent 发的请求 (审批) 是数字 id, 回包也会出现在 acp 流里
    const pid = `rec-${n}`;
    A.send({ t: "acp_out", sid, m: { jsonrpc: RPC, id: pid, method: PROMPT, params: { prompt: [{ type: "text", text }] } } });
    const seen = new Set();
    let tool = false;
    const timer = setInterval(() => {
      for (const f of A.frames.slice(m0)) if (f.t === "perm_req" && !seen.has(f.rid)) (seen.add(f.rid), allow(f));
      const u = (f) => f.t === "acp" && f.m.params?.update;
      if (!tool && onTool && A.frames.slice(m0).some((f) => u(f)?.sessionUpdate === "tool_call" && u(f).kind === "execute")) (tool = true), onTool();
    }, 200);
    try {
      const r = await A.wait((f) => f.t === "acp" && f.m.id === pid && f.m.method === undefined && (f.m.result || f.m.error), m0, TURN_MS);
      console.log(`第 ${n} 轮: ${JSON.stringify(r.m.result ?? r.m.error)} 审批 ${seen.size} 次`);
    } finally {
      clearInterval(timer);
    }
  };
  await turn(1, TURN1);
  // 第二轮: 审批照样放行, 长命令开跑 CANCEL_AFTER_MS 后发 session/cancel (停止)
  const cancel = () => A.send({ t: "acp_out", sid, m: { jsonrpc: RPC, method: "session/cancel", params: {} } });
  await turn(2, TURN2, () => setTimeout(cancel, CANCEL_AFTER_MS));
  await A.hx("session/close", { sid });
  await new Promise((r) => setTimeout(r, 1500));
  await A.close();
  agent.close();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const out = path.join(OUT_DIR, `${id}.jsonl`);
  const meta = { agent: inst.name, kind: inst.kind, cmd: [inst.cmd, ...(inst.args ?? [])].join(" "), model, mode, recorded: new Date().toISOString().slice(0, 10), turns: [TURN1, TURN2], note: "第 2 轮中途 session/cancel (停止)" };
  console.log(`写入 ${out}: ${sanitize(raw, out, cwd, meta)} 条`);
  fs.rmSync(home, { recursive: true, force: true });
}

const [sub, ...rest] = process.argv.slice(2);
if (sub === "tee") {
  const i = rest.indexOf("--");
  tee(rest[0], rest[i + 1], rest.slice(i + 2));
} else if (sub === "sanitize") {
  console.log(sanitize(rest[0], rest[1], rest[2], { note: "手动脱敏" }));
} else if (sub === "run") {
  const opt = (k) => (rest.indexOf(k) >= 0 ? rest[rest.indexOf(k) + 1] : undefined);
  run(rest[0], opt("--model"), opt("--cwd"), opt("--mode")).then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
} else if (sub) {
  console.error("子命令: run <实例 id> [--model M] [--cwd DIR] | tee <raw> -- <cmd> [args] | sanitize <raw> <out> <cwd>");
  process.exit(2);
}
