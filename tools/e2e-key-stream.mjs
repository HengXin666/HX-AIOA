#!/usr/bin/env node
// 群密钥收消息走 /ctx/stream 的线上实测 (#1195): 主账号建一次性群与群密钥, 真 CLI (本仓库版本) watch, 逐项验完删群清掉
// 环境变量: AIOA_SERVER, AIOA_TOKEN (主账号凭证, 颁群密钥只有主账号能做); 可选 E2E_KEEP=1 不清理 (排查用)
// 证据: CLI 进程里每次 new WebSocket 的地址 (预加载钩子打到 stderr), 主人读的 legacy-use 里这把 key 的 ws 次数, 外接口径 /ctx/legacy-use 前后对比
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const server = process.env.AIOA_SERVER?.replace(/\/$/, "");
const token = process.env.AIOA_TOKEN;
if (!server || !token) {
  console.error("需要环境变量 AIOA_SERVER 和 AIOA_TOKEN (主账号)");
  process.exit(1);
}
const V1 = "/api/v1";
const RUN = Date.now().toString(36);
const GROUP = `e2e-key-stream-${RUN}`;
const NAME = `线上实测-${RUN.slice(-4)}`;
const CLI = new URL("../cli/src/main.mjs", import.meta.url).pathname;
const HOME = mkdtempSync(join(tmpdir(), "hxaioa-ks-"));
const HOOK = join(HOME, "ws-hook.mjs");
const enc = encodeURIComponent;
const run = promisify(execFile);
let failed = 0;

// 每次建 WebSocket 都把地址 (去掉 token 参数) 打到 stderr, 用来证明连的是哪个入口
writeFileSync(
  HOOK,
  `const W = globalThis.WebSocket;
globalThis.WebSocket = class extends W {
  constructor(url, ...rest) {
    const u = new URL(String(url)); u.searchParams.delete("token"); u.searchParams.delete("key");
    process.stderr.write("[ws] " + u.pathname + (u.search ? u.search : "") + "\\n");
    super(url, ...rest);
  }
};
`,
);

function check(name, ok, detail = "") {
  console.log(`${ok ? "✓" : "✗"} ${name}${detail === "" ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}`}`);
  if (!ok) failed += 1;
}

async function api(method, path, body, auth = token) {
  const res = await fetch(server + path, { method, headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const env = { ...process.env, HXAIOA_HOME: HOME, AIOA_SERVER: "", AIOA_KEY: "", NODE_OPTIONS: `--import ${HOOK}` };
const cli = (...args) => run("node", [CLI, ...args], { env, timeout: 30_000 }).then((r) => ({ code: 0, out: r.stdout, err: r.stderr }), (e) => ({ code: e.code, out: e.stdout ?? "", err: e.stderr ?? "" }));

/** 常驻子进程: 收集 stdout / stderr, 等它退出。 */
function spawnCli(...args) {
  const p = spawn("node", [CLI, ...args], { env });
  const got = { out: "", err: "", code: null };
  p.stdout.on("data", (d) => (got.out += d));
  p.stderr.on("data", (d) => (got.err += d));
  const exited = new Promise((r) => p.on("exit", (code) => r((got.code = code))));
  return { p, got, exited };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wsLines = (s) => s.split("\n").filter((l) => l.startsWith("[ws] "));
const within = (pr, ms) => Promise.race([pr, sleep(ms).then(() => "timeout")]);
const legacyOf = async (keyId) => (await api("GET", `${V1}/chat-agent/legacy-use`)).data?.uses?.find((u) => u.keyId === keyId);

let keyId = "";
try {
  const before = (await api("GET", `${V1}/ctx/legacy-use`)).data;
  const made0 = await api("PATCH", `${V1}/chats/${enc(GROUP)}`, { title: `群密钥线上实测 ${RUN}` });
  check("建一次性群", made0.status === 200, made0);
  const made = await api("POST", `${V1}/chats/${enc(GROUP)}/agents`, { name: NAME, reads: [GROUP] });
  check("颁一次性群密钥", made.status === 200 && !!made.data?.key, made.status);
  const key = made.data.key;
  keyId = made.data.agent.keyId;

  const login = await cli("login", server, key);
  check("CLI login", login.code === 0 && login.out.includes(NAME), login.out + login.err);
  const ver = await cli("--version");
  console.log(`  CLI ${ver.out.trim() || ver.err.trim()}`);

  // 1) watch --once: 主人发一条, 收到即退出; 只连 /ctx/stream
  const w1 = spawnCli("watch", "--once", "--timeout", "30", "--json");
  await sleep(3000);
  const pres = await api("GET", `${V1}/chats/${enc(GROUP)}/presence`);
  check("watch 期间 presence 显示在监听", JSON.stringify(pres.data ?? {}).includes(keyId) || JSON.stringify(pres.data ?? {}).includes(NAME), pres.data);
  await api("POST", `${V1}/messages`, { text: `@${NAME} 线上实测 ${RUN}`, channel: GROUP });
  const c1 = await within(w1.exited, 30_000);
  check("watch --once 收到主人那条并退出 0", c1 === 0 && w1.got.out.includes(`线上实测 ${RUN}`), { code: c1, out: w1.got.out.slice(0, 300), err: w1.got.err.slice(0, 300) });
  const ws1 = wsLines(w1.got.err);
  check("watch 只连 /api/v1/ctx/stream", ws1.length > 0 && ws1.every((l) => l.startsWith(`[ws] ${V1}/ctx/stream`)), ws1);
  check("watch 没连 role=chat", !w1.got.err.includes("role=chat"), ws1);
  console.log(`  WS 地址: ${ws1.join(" | ")}`);

  // 2) next --wait 也走流
  const w2 = spawnCli("next", "--wait", "30");
  await sleep(3000);
  await api("POST", `${V1}/messages`, { text: `@${NAME} next 实测 ${RUN}`, channel: GROUP });
  const c2 = await within(w2.exited, 35_000);
  const ws2 = wsLines(w2.got.err);
  check("next --wait 被叫醒", c2 === 0, { code: c2, out: w2.got.out.slice(0, 200), err: w2.got.err.slice(0, 300) });
  check("next --wait 等待只连 /ctx/stream, 不连 role=chat", ws2.every((l) => l.startsWith(`[ws] ${V1}/ctx/stream`)) && !w2.got.err.includes("role=chat"), ws2);

  // 3) 服务端口径: 这把 key 的 role=chat 次数为 0 (next 是一轮协议本来就记, 只看 ws)
  const u = await legacyOf(keyId);
  check("legacy-use 里这把 key 的 role=chat (ws) 为 0", !u?.hits?.ws, u ?? "没有记录");
  console.log(`  这把 key 的旧入口记录: ${JSON.stringify(u?.hits ?? {})}`);

  // 4) 删 key: 常驻 watch 立刻退出 1 并提示密钥失效, 之后不再请求
  const w3 = spawnCli("watch", "--json");
  await sleep(3000);
  const t0 = Date.now();
  const gone = await api("DELETE", `${V1}/chats/${enc(GROUP)}/agents/${enc(keyId)}`);
  check("删掉群密钥", gone.status === 200, gone);
  const c3 = await within(w3.exited, 15_000);
  check("删 key 后常驻 watch 退出 1 并提示密钥失效", c3 === 1 && w3.got.err.includes("密钥已失效"), { code: c3, err: w3.got.err.slice(-300) });
  console.log(`  删 key 到 watch 退出: ${Date.now() - t0} ms`);
  if (c3 === "timeout") w3.p.kill();
  keyId = "";

  const after = (await api("GET", `${V1}/ctx/legacy-use`)).data;
  console.log(`  外接口径 ws 次数: 前 ${before?.entries?.ws?.n ?? "?"} 后 ${after?.entries?.ws?.n ?? "?"}`);
} finally {
  if (!process.env.E2E_KEEP) {
    if (keyId) await api("DELETE", `${V1}/chats/${enc(GROUP)}/agents/${enc(keyId)}`);
    const del = await api("DELETE", `${V1}/chats/${enc(GROUP)}`);
    check("清掉一次性群 (消息与密钥一起删)", del.status === 200, del);
    const left = (await api("GET", `${V1}/chats`)).data?.chats?.find((m) => m.channel === GROUP);
    check("群只剩墓碑, 没有 Agent", !left || (!!left.deleted && !left.agents), left);
    rmSync(HOME, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} 项失败` : "全部通过");
process.exit(failed ? 1 : 0);
