// 探针一键更新端到端 (#206): 装一个旧版 (pv 改小) 的探针并用守护循环跑着 → 主账号发更新 → 收到下载 / 重启进度 → 新版回来 pv 是最新
// 用法: 先把 tools/probe*.mjs 复制到 server/public/ 再起 wrangler dev --local, 然后
//   AIOA_SERVER=http://127.0.0.1:8799 AIOA_SETUP_CODE=<SETUP_CODE> node tools/e2e-probe-update.mjs
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = process.env.AIOA_SERVER;
const CODE = process.env.AIOA_SETUP_CODE;
if (!SERVER || !CODE) {
  console.error("需要环境变量 AIOA_SERVER, AIOA_SETUP_CODE");
  process.exit(2);
}
const V1 = "/api/v1";
const OWNER = "upowner";
const PASS = "password-123";
const SUBJECT = "e2e-up";
const WAIT_MS = 60_000;
const TOOLS = fileURLToPath(new URL(".", import.meta.url));
const FILES = ["probe.mjs", "probe-link.mjs", "probe-update.mjs", "probe-state.mjs", "probe-alert.mjs", "probe-term.mjs", "probe-term-ring.mjs", "probe-fs.mjs", "probe-agent-platform.mjs"];

let passed = 0;
const failures = [];
const check = (name, ok, detail = "") => (ok ? passed++ : failures.push(`${name} ${detail}`), console.log(`${ok ? "通过" : "失败"}: ${name}`));
const call = async (method, path, token, body) => {
  const res = await fetch(SERVER + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let r = await call("POST", `${V1}/setup`, null, { code: CODE, name: OWNER, password: PASS, device: { name: "e2e", platform: "e2e" } });
if (r.status !== 200) r = await call("POST", `${V1}/auth/login`, null, { name: OWNER, password: PASS, device: { name: "e2e", platform: "e2e" } });
check("母号登录", r.status === 200);
const access = r.body.access;
r = await call("POST", `${V1}/probes`, access, { name: SUBJECT, shell: true });
const key = r.body.key;

// 旧版: 和新版一样的文件, 只是版本号小一号 (模拟上一次部署的探针)
const dir = mkdtempSync(join(tmpdir(), "probe-e2e-up-"));
for (const f of FILES) cpSync(join(TOOLS, f), join(dir, f));
const src = readFileSync(join(dir, "probe.mjs"), "utf8");
const pv = Number(src.match(/const PROBE_VERSION = (\d+);/)[1]);
writeFileSync(join(dir, "probe.mjs"), src.replace(/const PROBE_VERSION = \d+;/, `const PROBE_VERSION = ${pv - 1};`));
// 守护循环, 相当于 systemd 的 Restart=always
const env = { ...process.env, HOME: dir, AIOA_SERVER: SERVER, AIOA_TOKEN: key, AIOA_SUBJECT: SUBJECT, AIOA_SHELL: "1", AIOA_SUPERVISED: "1" };
const sup = spawn("bash", ["-c", `while true; do "${process.execPath}" probe.mjs >> probe.log 2>&1; sleep 1; done`], { cwd: dir, env, stdio: "ignore", detached: true });

const ws = new WebSocket(`${SERVER.replace(/^http/, "ws")}/ws?token=${access}&device=e2e-up`);
const frames = [];
ws.onmessage = (e) => e.data !== "pong" && frames.push(JSON.parse(e.data));
await new Promise((res) => (ws.onopen = res));
ws.send(JSON.stringify({ t: "watch", subjects: [SUBJECT] }));
const until = async (pred) => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    const hit = frames.find(pred);
    if (hit) return hit;
    await new Promise((res) => setTimeout(res, 200));
  }
  return null;
};
const hostPv = (want) => (f) => f.t === "hosts" && f.hosts.some((h) => h.subject === SUBJECT && h.online && h.info.pv === want);

check("旧版探针上线", (await until(hostPv(pv - 1))) !== null);
frames.length = 0;
r = await call("POST", `${V1}/probes/${SUBJECT}/update`, access);
check("发出更新", r.status === 200);
const dl = await until((f) => f.t === "probe_update_status" && f.stage === "download" && f.total > 0 && f.done === f.total);
check("收到下载进度且下完", dl !== null);
check("自检通过后报重启", (await until((f) => f.t === "probe_update_status" && f.stage === "restart")) !== null);
check("新版回来, pv 是最新", (await until(hostPv(pv))) !== null);
check("没有报错阶段", !frames.some((f) => f.t === "probe_update_status" && f.stage === "error"));
check("旧版备份在 .prev", existsSync(join(dir, ".prev", "probe.mjs")) && readFileSync(join(dir, ".prev", "probe.mjs"), "utf8").includes(`PROBE_VERSION = ${pv - 1}`));
await new Promise((res) => setTimeout(res, 32_000));
check("稳定后清掉开机标记", !existsSync(join(dir, ".update-boot.json")));

ws.close();
process.kill(-sup.pid, "SIGKILL");
await call("DELETE", `${V1}/probes/${SUBJECT}`, access);
rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
for (const f of failures) console.log(`  - ${f}`);
process.exit(failures.length ? 1 : 0);
