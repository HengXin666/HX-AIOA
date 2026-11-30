// 真机拉起 (#126 跨平台): 用安装脚本装好的目录 (文件, env) 真起一次探针, 不连服务端
// 用法: node tools/e2e-agent-launch.mjs <安装目录>   (CI: e2e-agent-install.sh / .ps1 在卸载前调用)
// 验证: 探针用装好的文件与 env 起来, Agent 直连端口能连上, 跑几秒不退出; 结束时整组杀掉。Agent 数据放临时目录, 服务端指向不可达地址
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const dir = process.argv[2];
const WAIT_MS = 20_000;
const ALIVE_MS = 3000;
const LISTEN_RE = /直连已监听 ([\d.]+):(\d+)/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
const fails = [];
function check(what, cond, info = "") {
  if (cond) {
    pass++;
    console.log(`通过: ${what}`);
  } else {
    fails.push(what);
    console.log(`失败: ${what}${info ? ` (${String(info).slice(-600)})` : ""}`);
  }
}

if (!dir || !fs.existsSync(path.join(dir, "probe.mjs"))) {
  console.error(`用法: node tools/e2e-agent-launch.mjs <安装目录> (没找到 ${dir}/probe.mjs)`);
  process.exit(2);
}
// env 文件: KEY=VALUE 每行一个 (Windows 可能带 \r)
const env = {};
for (const line of fs.readFileSync(path.join(dir, "env"), "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i > 0) env[line.slice(0, i)] = line.slice(i + 1);
}
check("env 带服务端, key 与 Agent 开关", env.AIOA_SERVER && env.AIOA_TOKEN && env.AIOA_AGENT === "1", JSON.stringify(Object.keys(env)));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "aioa-launch-"));
const child = spawn(process.execPath, [path.join(dir, "probe.mjs")], {
  cwd: dir,
  env: { ...process.env, ...env, AIOA_SERVER: "http://127.0.0.1:9", AIOA_AGENT_LISTEN: "127.0.0.1:0", AIOA_AGENT_HOME: home, AIOA_SHELL: "0" },
  stdio: ["ignore", "pipe", "pipe"],
  detached: process.platform !== "win32",
});
let log = "";
child.stdout.on("data", (d) => (log += d));
child.stderr.on("data", (d) => (log += d));
let exited = null;
child.on("exit", (code, sig) => (exited = { code, sig }));

const t0 = Date.now();
while (!LISTEN_RE.test(log) && !exited && Date.now() - t0 < WAIT_MS) await sleep(100);
const m = LISTEN_RE.exec(log);
check("探针从安装目录起来, Agent 直连在监听", !!m, log);
if (m) {
  const ok = await new Promise((r) => {
    const s = net.connect(Number(m[2]), m[1], () => (s.end(), r(true)));
    s.on("error", () => r(false));
  });
  check("直连端口能连上", ok);
}
await sleep(ALIVE_MS);
check(`跑 ${ALIVE_MS / 1000} 秒没退出 (连不上服务端只重试)`, !exited, `${JSON.stringify(exited)} ${log}`);

if (!exited) {
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else process.kill(-child.pid, "SIGTERM");
  const t1 = Date.now();
  while (!exited && Date.now() - t1 < 5000) await sleep(100);
  check("停止后进程退出", !!exited);
}
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${pass} 项通过, ${fails.length} 项失败${fails.length ? `: ${fails.join(", ")}` : ""}`);
process.exit(fails.length ? 1 : 0);
