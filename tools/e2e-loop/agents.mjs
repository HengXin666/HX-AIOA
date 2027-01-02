// 端到端实测的两个 Agent 与主人 (#2544): 主人走账号接口与推送连接, 本地 Agent 与云 Agent 各用一份 HXAIOA_HOME 跑真 CLI
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const V1 = "/api/v1";
const CLI = new URL("../../cli/src/main.mjs", import.meta.url).pathname;
const CLI_MS = 30_000;
const WAIT_MS = 8000;
const run = promisify(execFile);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 账号接口: 回状态与解析好的正文。 */
export const apiOf = (server) => async (method, path, auth, body) => {
  const res = await fetch(server + V1 + path, { method, headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    // 非 JSON 原样
  }
  return { status: res.status, data };
};

/** 主人的推送连接: 发消息 (可 @, 可发进议题) 并等回显。 */
export function ownerStream(server, token) {
  const ws = new WebSocket(`${server.replace(/^http/, "ws")}${V1}/stream?${new URLSearchParams({ token, device: "e2e-loop" })}`);
  const frames = [];
  ws.onmessage = (e) => frames.push(JSON.parse(String(e.data)));
  const open = new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let n = 0;
  return {
    frames,
    async say(channel, text, extra = {}) {
      await open;
      const cid = `loop-${(n += 1)}`;
      ws.send(JSON.stringify({ t: "send", cid, channel, body: { kind: "text", text }, ...extra }));
      const end = Date.now() + WAIT_MS;
      while (Date.now() < end) {
        const hit = frames.find((f) => f.t === "ev" && f.ev?.cid === cid);
        if (hit) return hit.ev;
        await sleep(100);
      }
      return null;
    },
    close: () => ws.close(),
  };
}

/** 一个 Agent 的真 CLI: 各自的 HXAIOA_HOME, 跑完删掉; listen 在后台挂着 (人员池按它算在线)。 */
export function agentCli(label) {
  const home = mkdtempSync(join(tmpdir(), `aioa-loop-${label}-`));
  const env = { ...process.env, HXAIOA_HOME: home, AIOA_SERVER: "", AIOA_KEY: "", AIOA_CTX_TOKEN: "" };
  const bg = [];
  const stop = () => {
    for (const c of bg) if (c.exitCode === null) c.kill("SIGTERM");
    rmSync(home, { recursive: true, force: true });
  };
  process.on("exit", stop);
  return {
    label,
    async ctx(...args) {
      const r = await run("node", [CLI, "ctx", ...args], { env, timeout: CLI_MS }).then(
        (x) => ({ code: 0, out: x.stdout, err: x.stderr }),
        (e) => ({ code: e.code ?? 1, out: e.stdout ?? "", err: e.stderr ?? String(e) }),
      );
      return r;
    },
    async json(...args) {
      const r = await this.ctx(...args, "--json");
      if (r.code !== 0) throw new Error(`${label}: hxaioa ctx ${args.join(" ")} 退出 ${r.code}: ${r.err || r.out}`);
      return JSON.parse(r.out);
    },
    listen(seconds) {
      const child = spawn("node", [CLI, "ctx", "listen", "--timeout", String(seconds)], { env, stdio: ["ignore", "pipe", "pipe"] });
      const st = { out: "", err: "" };
      child.stdout.on("data", (d) => (st.out += d));
      child.stderr.on("data", (d) => (st.err += d));
      bg.push(child);
      return st;
    },
    stop,
  };
}

/** 等条件成立: 每 poll 毫秒问一次, 到点回 null。 */
export async function until(fn, ms, poll = 500) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(poll);
  }
  return null;
}
