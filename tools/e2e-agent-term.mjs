// 终端 PTY 真起 (#126 跨平台): Linux / macOS 走 python3, Windows 走 node-pty (ConPTY, CI 装在 tools/node_modules)
// 用法: node tools/e2e-agent-term.mjs   退出码 0 = 通过. 在 shell 里算 6*7 (bash 与 PowerShell 都认 $((6*7))), 输出里要出现 4242 而回显里没有
import { createTerminals } from "./probe-term.mjs";

const WAIT_MS = 20_000;
const MARK = "4242";
const CMD = "echo 42$((6*7))\r";
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[@-_]/g;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
const fails = [];
function check(what, cond, info = "") {
  if (cond) {
    pass++;
    console.log(`通过: ${what}`);
  } else {
    fails.push(what);
    console.log(`失败: ${what}${info ? ` (${String(info).slice(-400)})` : ""}`);
  }
}

const frames = [];
const term = createTerminals((f) => frames.push(f));
const SID = "e2e";
term.handle({ t: "term_open", sid: SID, cols: 100, rows: 30, cwd: process.cwd() });
const ready = frames.find((f) => f.sid === SID && (f.t === "term_ready" || f.t === "term_close"));
check(`终端打开 (${process.platform})`, ready?.t === "term_ready", ready?.reason);

const out = () => frames.filter((f) => f.t === "term" && f.sid === SID).map((f) => Buffer.from(f.d, "base64").toString("utf8")).join("").replace(ANSI_RE, "");
if (ready?.t === "term_ready") {
  // 等 shell 起来 (出提示符或任何输出) 再敲命令
  const t0 = Date.now();
  while (!out() && Date.now() - t0 < WAIT_MS) await sleep(100);
  await sleep(500);
  term.handle({ t: "term", sid: SID, d: Buffer.from(CMD).toString("base64") });
  const t1 = Date.now();
  while (!out().includes(MARK) && Date.now() - t1 < WAIT_MS) await sleep(100);
  check("shell 执行命令, 输出回到前端", out().includes(MARK), out());
  term.handle({ t: "term_resize", sid: SID, cols: 120, rows: 40 });
  check("改尺寸不断开", !frames.some((f) => f.t === "term_close" && f.sid === SID));
  term.handle({ t: "term_close", sid: SID, reason: "e2e" });
}
term.closeAll();
console.log(`\n${pass} 项通过, ${fails.length} 项失败${fails.length ? `: ${fails.join(", ")}` : ""}`);
process.exit(fails.length ? 1 : 0);
