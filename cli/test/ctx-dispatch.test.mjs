// hxaioa ctx agents / ask / reply (#861): 调度颁发人网关里的云 Agent
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const AGENTS = { agents: [{ gateway: "gw1", gatewayName: "VPS", agentId: "bot1", name: "助理", accountId: "a1", busy: false }, { gateway: "gw1", gatewayName: "VPS", agentId: "bot2", name: "写手", busy: true, activity: "正在写" }] };

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/agents` ? { json: AGENTS } : handler(r)));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

test("ctx agents 列出; ask 按名字找到 Agent 发活, --wait 取到回复; reply 按 messageId 取", async () => {
  let polls = 0;
  const { srv, dir } = await logged((r) => {
    if (r.method === "POST" && r.path === `${CTX}/dispatch`) return { json: { messageId: "m1", gateway: "gw1", agentId: "bot1", projectId: "p1" } };
    if (r.path === `${CTX}/dispatch/m1`) return { json: ++polls < 2 ? { messageId: "m1", pending: true } : { messageId: "m1", pending: false, text: "做完了" } };
    return undefined;
  });
  try {
    const list = await run(dir, srv.base, ["ctx", "agents"]);
    assert.equal(list.code, 0, list.stderr);
    assert.match(list.stdout, /助理 \(gw1\/bot1\) 网关 VPS 空闲\n写手 \(gw1\/bot2\) 网关 VPS 忙: 正在写/);
    const ask = await run(dir, srv.base, ["ctx", "ask", "助理", "做 A", "--project", "p1", "--wait", "10"]);
    assert.equal(ask.code, 0, ask.stderr);
    assert.deepEqual(srv.reqs.find((r) => r.method === "POST").body, { gateway: "gw1", agentId: "bot1", text: "做 A", projectId: "p1" });
    assert.equal(ask.stdout.trim(), "做完了");
    const reply = await run(dir, srv.base, ["ctx", "reply", "m1", "--json"]);
    assert.equal(JSON.parse(reply.stdout).text, "做完了");
    const none = await run(dir, srv.base, ["ctx", "ask", "没有这个", "x"]);
    assert.equal(none.code, 1);
    assert.match(none.stderr, /没有叫 没有这个 的网关 Agent/);
  } finally {
    await srv.close();
  }
});

test("ctx mcp: stdio JSON-RPC, initialize / tools/list / tools/call gateway_agents, 通知不回", async () => {
  const { srv, dir } = await logged(() => undefined);
  try {
    const main = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
    const child = spawn(process.execPath, [main, "ctx", "mcp"], { env: { ...process.env, HXAIOA_HOME: dir, HXAIOA_NO_SELF_UPDATE: "1" } });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    const lines = [{ id: 1, method: "initialize", params: {} }, { method: "notifications/initialized" }, { id: 2, method: "tools/list" }, { id: 3, method: "tools/call", params: { name: "gateway_agents", arguments: {} } }];
    child.stdin.end(lines.map((l) => JSON.stringify({ jsonrpc: "2.0", ...l })).join("\n") + "\n");
    const code = await new Promise((r) => child.on("close", r));
    assert.equal(code, 0);
    const res = stdout.trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(res.map((r) => r.id), [1, 2, 3]);
    assert.equal(res[0].result.serverInfo.name, "hxaioa-ctx");
    assert.deepEqual(res[1].result.tools.map((t) => t.name), ["gateway_agents", "gateway_ask", "gateway_reply"]);
    assert.match(res[2].result.content[0].text, /^助理 \(gw1\/bot1\)/);
  } finally {
    await srv.close();
  }
});
