// hxaioa ctx agents / ask / reply (#861): 调度颁发人网关里的云 Agent
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const AGENTS = { agents: [{ gateway: "gw1", gatewayName: "VPS", agentId: "bot1", name: "助理", accountId: "a1", busy: false }, { gateway: "gw1", gatewayName: "VPS", agentId: "bot2", name: "写手", busy: true, activity: "正在写" }] };

async function logged(handler, agents = AGENTS) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/agents` ? { json: agents } : handler(r)));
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
    const { cid, ...posted } = srv.reqs.find((r) => r.method === "POST").body;
    assert.deepEqual(posted, { gateway: "gw1", agentId: "bot1", text: "做 A", projectId: "p1" });
    assert.ok(cid, "带去重键");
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

const HELLO = { t: "ctx_stream_hello", cursor: 0, head: 0, filter: { kinds: ["ask_reply"] }, heartbeatS: 30, ask: true };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test("ask/reply --wait (#1169): 订 /ctx/stream 的 ctx_ask, 连上取一次对账, 别的 messageId 不理, 这条的帧到了取一次就返回, 不按秒轮询", async () => {
  const { waitReply } = await import("../src/ctx-dispatch.mjs");
  let done = false;
  const srv = await fakeServer((r) => (r.path === `${CTX}/dispatch/hark_m1` ? { json: done ? { messageId: "hark_m1", pending: false, text: "额度剩 60%" } : { messageId: "hark_m1", pending: true } } : undefined), { ws: true });
  srv.srv.on("ws", async () => {
    await pause(50);
    srv.push(HELLO);
    await pause(300);
    srv.push({ t: "ctx_ask", event: { kind: "ask_reply", messageId: "m9", gateway: "gw1", status: "done", ts: 1 } });
    await pause(100);
    done = true;
    srv.push({ t: "ctx_ask", event: { kind: "ask_reply", messageId: "m1", gateway: "gw1", status: "done", ts: 2 } });
  });
  try {
    const t0 = Date.now();
    const r = await waitReply({ server: srv.base, key: "hxc_t" }, "hark_m1", 20);
    assert.deepEqual([r.pending, r.text], [false, "额度剩 60%"]);
    assert.ok(Date.now() - t0 < 3000, "帧到即返回");
    const ws = srv.reqs.find((x) => x.method === "WS");
    assert.equal(ws.path, `${CTX}/stream`);
    assert.equal(ws.query.kind, "ask_reply", "只订回复到帧, 不收群消息");
    const gets = srv.reqs.filter((x) => x.path === `${CTX}/dispatch/hark_m1`);
    assert.equal(gets.length, 2, "连上对账一次 + 这条的帧一次; 别的 messageId 的帧不取");
    assert.ok(gets.every((x) => x.query.wait === undefined));
  } finally {
    await srv.close();
  }
});

test("ask/reply --wait (#1169): WS 连不上退回 ?wait= 长轮询, 服务端回复到才回, 不 sleep 退避", async () => {
  const { waitReply } = await import("../src/ctx-dispatch.mjs");
  let n = 0;
  const srv = await fakeServer(async (r) => {
    if (r.path !== `${CTX}/dispatch/m1`) return undefined;
    await pause(150);
    return { json: ++n < 2 ? { messageId: "m1", pending: true, waited: true } : { messageId: "m1", pending: false, text: "好", waited: true } };
  });
  try {
    const t0 = Date.now();
    const r = await waitReply({ server: srv.base, key: "hxc_t" }, "m1", 20);
    assert.equal(r.text, "好");
    assert.ok(Date.now() - t0 < 2000, "服务端挂起过 (waited) 就不再退避等");
    const gets = srv.reqs.filter((x) => x.path === `${CTX}/dispatch/m1`);
    assert.deepEqual(gets.map((x) => Number(x.query.wait) > 0), [true, true], "每次都带 ?wait=");
    assert.ok(Number(gets[0].query.wait) <= 20);
  } finally {
    await srv.close();
  }
});

test("ask/reply --wait (#1169): 服务端不推 (hello 没有 ask) 且秒回 pending 的旧服务端按旧退避, 到点再取一次就返回", async () => {
  const { waitReply } = await import("../src/ctx-dispatch.mjs");
  const at = [];
  const srv = await fakeServer((r) => (r.path === `${CTX}/dispatch/m1` ? (at.push(Date.now()), { json: { messageId: "m1", pending: true } }) : undefined), { ws: true });
  srv.srv.on("ws", async () => {
    await pause(30);
    srv.push({ ...HELLO, ask: undefined });
  });
  try {
    const r = await waitReply({ server: srv.base, key: "hxc_t" }, "m1", 5);
    assert.equal(r.pending, true);
    const gaps = at.slice(1).map((t, i) => Math.round((t - at[i]) / 1000));
    assert.deepEqual(gaps, [3, 2]);
  } finally {
    await srv.close();
  }
});

test("ctx ask (#880): 发活卡住超时重试沿用同一个 cid; 服务端 5xx 不重发", async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let n = 0;
  const { srv, dir } = await logged(async (r) => {
    if (r.method !== "POST" || r.path !== `${CTX}/dispatch`) return undefined;
    if (r.body.text === "坏") return { status: 502, json: { error: "连不上云端" } };
    if (n++ === 0) await sleep(1500);
    return { json: { messageId: "m1", gateway: "gw1", agentId: "bot1" } };
  });
  try {
    const ok = await run(dir, srv.base, ["ctx", "ask", "gw1/bot1", "做 A"], { HXAIOA_SEND_TIMEOUT_MS: "300" });
    assert.equal(ok.code, 0, ok.stderr);
    const cids = srv.reqs.filter((r) => r.method === "POST" && r.body.text === "做 A").map((r) => r.body.cid);
    assert.equal(cids.length, 2, "第一次超时重试一次");
    assert.ok(cids[0]);
    assert.equal(cids[0], cids[1], "重试沿用同一个 cid");
    const bad = await run(dir, srv.base, ["ctx", "ask", "gw1/bot1", "坏", "--cid", "k1"]);
    assert.equal(bad.code, 6, "5xx 归网络 (#998 片4)");
    const tries = srv.reqs.filter((r) => r.method === "POST" && r.body.text === "坏");
    assert.equal(tries.length, 1, "5xx 不重发");
    assert.equal(tries[0].body.cid, "k1", "--cid 原样带上");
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
    assert.deepEqual(res[1].result.tools.map((t) => t.name), ["gateway_agents", "gateway_agent_rename", "gateway_agent_move", "gateway_ask", "gateway_reply"]);
    assert.match(res[2].result.content[0].text, /^助理 \(gw1\/bot1\)/);
  } finally {
    await srv.close();
  }
});

const RICH = { gateway: "gw1", gatewayName: "VPS", agentId: "bot3", name: "研究员", accountId: "a3", groupId: "g2", group: "[工作区]", busy: true, busySource: "run", quotaLeft: 100, quotaFull: true, quotaMeters: [{ label: "今日", used: 0, limit: 100, unit: "count" }] };

test("#877 ctx agents: [分组] 前缀, 额度满与 已用/总量, 派的活在跑; --group --full 进查询; agent rename / move 发 PATCH", async () => {
  const { srv, dir } = await logged((r) => {
    if (r.method === "PATCH" && r.path === `${CTX}/agents/gw1/bot1`) return { json: { ...AGENTS.agents[0], ...(r.body.name ? { name: r.body.name } : {}), ...(r.body.group ? { group: r.body.group } : {}) } };
    return undefined;
  });
  srv.reqs.length = 0;
  try {
    const { agentLine } = await import("../src/ctx-dispatch.mjs");
    assert.equal(agentLine(RICH), "[工作区] 研究员 (gw1/bot3) 网关 VPS 忙 (派的活在跑) 额度满 (今日 0/100) [总量未知]");
    assert.equal(agentLine({ ...RICH, busy: false, quotaFull: false, quotaLeft: 40, quotaMeters: [{ label: "今日", used: 60, limit: 100, unit: "count" }] }), "[工作区] 研究员 (gw1/bot3) 网关 VPS 空闲 已用 60% (今日 60/100) [总量未知]");
    const list = await run(dir, srv.base, ["ctx", "agents", "--group", "[工作区]", "--full"]);
    assert.equal(list.code, 0, list.stderr);
    assert.deepEqual(srv.reqs.find((r) => r.path === `${CTX}/agents`).query, { quota: "1", full: "1", group: "[工作区]" });
    const ren = await run(dir, srv.base, ["ctx", "agent", "rename", "gw1/bot1", "助理 2"]);
    assert.equal(ren.code, 0, ren.stderr);
    assert.deepEqual(srv.reqs.find((r) => r.method === "PATCH").body, { name: "助理 2" });
    const mv = await run(dir, srv.base, ["ctx", "agent", "move", "助理", "新组", "--create"]);
    assert.equal(mv.code, 0, mv.stderr);
    assert.deepEqual(srv.reqs.filter((r) => r.method === "PATCH").at(-1).body, { group: "新组", create: true });
    assert.match(mv.stdout, /已改: \[新组\] 助理/);
  } finally {
    await srv.close();
  }
});

test("ctx dispatch 走桥接接进议题; release 让它回群; ask 提醒不用来派活 (#893)", async () => {
  const { srv, dir } = await logged((r) => {
    if (r.method === "POST" && r.path === `${CTX}/dispatch-bridge`) return { json: { grant: { id: "ctx_new", name: "助理-甲" }, delivered: true, placed: { groupId: "g_d", path: ["AIOA使用中", "Hark", "调度中"], name: "助理-甲" } } };
    if (r.method === "POST" && r.path === `${CTX}/grants/ctx_new/release`) return { json: { action: "room" } };
    if (r.method === "POST" && r.path === `${CTX}/dispatch`) return { json: { messageId: "m1", gateway: "gw1", agentId: "bot1" } };
    return undefined;
  });
  try {
    const miss = await run(dir, srv.base, ["ctx", "dispatch", "助理"]);
    assert.equal(miss.code, 1, "缺 --room");
    const noName = await run(dir, srv.base, ["ctx", "dispatch", "助理", "--room", "1"]);
    assert.equal(noName.code, 1, "#906 缺 --name");
    assert.match(noName.stderr, /业务职位-小名/);
    assert.equal((await run(dir, srv.base, ["ctx", "dispatch", "助理", "--room", "1", "--name", "甲"])).code, 1, "#906 名字不是 业务职位-小名");
    const d = await run(dir, srv.base, ["ctx", "dispatch", "助理", "--room", "1", "--topic", "#7", "--name", "助理-甲", "--workspace"]);
    assert.equal(d.code, 0, d.stderr);
    const { cid, ...sentBody } = srv.reqs.find((r) => r.path === `${CTX}/dispatch-bridge`).body;
    assert.deepEqual(sentBody, { gateway: "gw1", agentId: "bot1", room: "1", topic: 7, name: "助理-甲", workspace: true });
    assert.ok(typeof cid === "string" && cid.length > 0, "#998 自动带 cid");
    assert.match(d.stdout, /^已移到 AIOA使用中\/Hark\/调度中, 改名 助理-甲\n.*ctx:ctx_new.*议题 #7, /);
    // #1636 不写 --workspace 也默认带; --readonly 明说只读; 两个都写报错
    const bare = await run(dir, srv.base, ["ctx", "dispatch", "助理", "--room", "1", "--name", "助理-乙"]);
    assert.equal(bare.code, 0, bare.stderr);
    const { cid: _c1, ...bareBody } = srv.reqs.filter((r) => r.path === `${CTX}/dispatch-bridge`).at(-1).body;
    assert.deepEqual(bareBody, { gateway: "gw1", agentId: "bot1", room: "1", name: "助理-乙", workspace: true });
    assert.equal((await run(dir, srv.base, ["ctx", "dispatch", "助理", "--room", "1", "--name", "助理-丙", "--readonly"])).code, 0);
    const { cid: _c2, ...roBody } = srv.reqs.filter((r) => r.path === `${CTX}/dispatch-bridge`).at(-1).body;
    assert.deepEqual(roBody, { gateway: "gw1", agentId: "bot1", room: "1", name: "助理-丙", workspace: false, readonly: true });
    assert.equal((await run(dir, srv.base, ["ctx", "dispatch", "助理", "--room", "1", "--name", "助理-丁", "--readonly", "--workspace"])).code, 1);
    const rel = await run(dir, srv.base, ["ctx", "release", "ctx_new", "room"]);
    assert.equal(rel.code, 0, rel.stderr);
    assert.deepEqual(srv.reqs.find((r) => r.path === `${CTX}/grants/ctx_new/release`).body, { action: "room" });
    assert.equal((await run(dir, srv.base, ["ctx", "release", "ctx_new", "bogus"])).code, 1);
    const ask = await run(dir, srv.base, ["ctx", "ask", "助理", "在吗"]);
    assert.match(ask.stderr, /只用于探活/);
  } finally {
    await srv.close();
  }
});

const TREE = {
  agents: [
    { gateway: "gw1", gatewayName: "VPS", agentId: "b1", name: "甲", platform: "hark", groupId: "g_wait", busy: false },
    { gateway: "gw1", gatewayName: "VPS", agentId: "b2", name: "乙", groupId: "g_full", busy: true, busySource: "run" },
    { gateway: "gw1", gatewayName: "VPS", agentId: "b3", name: "丙", groupId: "g_gone", busy: false },
  ],
  groups: [
    { gateway: "gw1", id: "g_root_aioa", name: "AIOA使用中", order: 0, count: 0 },
    { gateway: "gw1", id: "g_root_local", name: "本地使用中", order: 1, count: 0 },
    { gateway: "gw1", id: "g_root_idle", name: "未使用", order: 2, count: 0 },
    { gateway: "gw1", id: "g_full", name: "满额度", parentId: "g_root_idle", count: 1 },
    { gateway: "gw1", id: "g_hark", name: "Hark", parentId: "g_root_aioa", count: 0 },
    { gateway: "gw1", id: "g_wait", name: "待命", parentId: "g_hark", count: 1 },
    { gateway: "gw1", id: "g_empty", name: "额度0", parentId: "g_root_idle", count: 0 },
  ],
};

test("#906 ctx agents 树: 一级总显示, 下级只显示有 Agent 的, 缩进两格, 带平台; 没有树时返回 null; 路径提示", async () => {
  const { agentTree, groupPaths } = await import("../src/ctx-dispatch.mjs");
  assert.equal(
    agentTree(TREE),
    ["AIOA使用中 (1)", "  Hark (1)", "    待命 (1)", "      甲 [hark] (gw1/b1) 空闲", "本地使用中 (0)", "未使用 (1)", "  满额度 (1)", "    乙 (gw1/b2) 忙 (派的活在跑)", "(未分组) (1)", "  丙 (gw1/b3) 空闲"].join("\n"),
  );
  assert.equal(agentTree({ agents: TREE.agents, groups: [{ gateway: "gw1", id: "g1", name: "工作", count: 1 }] }), null, "老服务端没有 parentId 时按单行输出");
  const two = agentTree({ agents: [...TREE.agents.slice(0, 1), { ...TREE.agents[1], gateway: "gw2", gatewayName: "家里" }], groups: [...TREE.groups, { gateway: "gw2", id: "r", name: "未使用", count: 0 }, { gateway: "gw2", id: "g_full", name: "满额度", parentId: "r", count: 1 }] });
  assert.match(two, /^网关 VPS\n  AIOA使用中 \(1\)/);
  assert.match(two, /\n网关 家里\n  未使用 \(1\)\n    满额度 \(1\)\n      乙 /);
  assert.deepEqual(groupPaths(TREE.groups), ["AIOA使用中", "本地使用中", "未使用", "未使用/满额度", "AIOA使用中/Hark", "AIOA使用中/Hark/待命", "未使用/额度0"]);
});

test("#906 ctx agents: 默认画树, --flat 回到单行, --group 路径原样进查询", async () => {
  const { srv, dir } = await logged(() => undefined, TREE);
  try {
    const tree = await run(dir, srv.base, ["ctx", "agents", "--group", "AIOA使用中/待命"]);
    assert.equal(tree.code, 0, tree.stderr);
    assert.match(tree.stdout, /^AIOA使用中 \(1\)\n  Hark \(1\)\n    待命 \(1\)\n      甲 \[hark\]/);
    assert.deepEqual(srv.reqs.find((r) => r.path === `${CTX}/agents`).query, { group: "AIOA使用中/待命" });
    await run(dir, srv.base, ["ctx", "agents", "--platform", "hark"]);
    assert.deepEqual(srv.reqs.filter((r) => r.path === `${CTX}/agents`).at(-1).query, { platform: "hark" }, "#906 --platform 进查询");
    const flat = await run(dir, srv.base, ["ctx", "agents", "--flat"]);
    assert.equal(flat.code, 0, flat.stderr);
    assert.match(flat.stdout, /^\[AIOA使用中\/Hark\/待命\] 甲 \(gw1\/b1\) 网关 VPS 空闲\n\[未使用\/满额度\] 乙/);
  } finally {
    await srv.close();
  }
});

test("#906 MCP gateway_agents 按树输出, platform 进查询", async () => {
  const { srv, dir } = await logged(() => undefined, TREE);
  try {
    const main = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
    const child = spawn(process.execPath, [main, "ctx", "mcp"], { env: { ...process.env, HXAIOA_HOME: dir, HXAIOA_NO_SELF_UPDATE: "1" } });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stdin.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "gateway_agents", arguments: { platform: "hark" } } }) + "\n");
    assert.equal(await new Promise((r) => child.on("close", r)), 0);
    assert.match(JSON.parse(stdout.trim()).result.content[0].text, /^AIOA使用中 \(1\)\n  Hark \(1\)\n    待命 \(1\)\n      甲 \[hark\]/);
    assert.deepEqual(srv.reqs.filter((r) => r.path === `${CTX}/agents`).at(-1).query, { platform: "hark" });
  } finally {
    await srv.close();
  }
});

// #998 回执: dispatch --cid 原样带上, 服务端回 dup 就打 "同 cid 已派过, 未重派"; --cid 不合法不发
test("#998 ctx dispatch --cid 幂等回执; ask 回执带 cid 与重复提示", async () => {
  const { srv, dir } = await logged((r) => {
    if (r.method === "POST" && r.path === `${CTX}/dispatch-bridge`) return { json: { grant: { id: "ctx_new", name: "助理-甲" }, delivered: true, dup: true } };
    if (r.method === "POST" && r.path === `${CTX}/dispatch`) return { json: { messageId: "m1", gateway: "gw1", agentId: "bot1", dup: true } };
    return undefined;
  });
  try {
    const d = await run(dir, srv.base, ["ctx", "dispatch", "gw1/bot1", "--room", "1", "--name", "助理-甲", "--cid", "job-998"]);
    assert.equal(d.code, 0, d.stderr);
    assert.equal(srv.reqs.find((r) => r.path === `${CTX}/dispatch-bridge`).body.cid, "job-998");
    assert.match(d.stdout, /\(同 cid job-998 已派过, 未重派\)/);
    const j = await run(dir, srv.base, ["ctx", "dispatch", "gw1/bot1", "--room", "1", "--name", "助理-甲", "--cid", "job-998", "--json"]);
    assert.deepEqual([JSON.parse(j.stdout).cid, JSON.parse(j.stdout).dup], ["job-998", true]);
    assert.equal((await run(dir, srv.base, ["ctx", "dispatch", "gw1/bot1", "--room", "1", "--name", "助理-甲", "--cid", "x".repeat(129)])).code, 1);
    assert.equal(srv.reqs.filter((r) => r.path === `${CTX}/dispatch-bridge`).length, 2, "不合法的不发");
    const a = await run(dir, srv.base, ["ctx", "ask", "gw1/bot1", "在吗", "--cid", "q1"]);
    assert.match(a.stdout, /messageId m1\) \(同 cid q1 已发过, 未重发\)/);
  } finally {
    await srv.close();
  }
});

// #1158: --pick 列服务端排好的可派列表与统计; dispatch auto 取第一个 (名字对不上不新接), 没有可派的退出 1
const PICKED = {
  agents: [],
  pick: [
    { gateway: "gw1", gatewayName: "VPS", agentId: "bot7", name: "前端-甲", attached: true, busy: false, quotaLeft: 40, quotaMeters: [{ label: "今日额度", used: 4_800_000, limit: 8_000_000, unit: "token" }] },
    { gateway: "gw1", gatewayName: "VPS", agentId: "bot9", name: "旧名", busy: false, quotaLeft: 95, quotaMeters: [{ label: "今日额度", used: 3_750, limit: 75_000, unit: "token" }] },
  ],
  stats: { total: 5, attached: 2, idle: 3, idleWithQuota: 2, quotaOut: 1, busy: 2 },
};

test("ctx agents --pick 带 pick=1, 列出档与统计; dispatch auto 选第一个并改成 --name", async () => {
  const { srv, dir } = await logged((r) => (r.method === "POST" && r.path === `${CTX}/dispatch-bridge` ? { json: { grant: { id: "ctx_n", name: "后端-乙" }, delivered: true } } : undefined), PICKED);
  try {
    const l = await run(dir, srv.base, ["ctx", "agents", "--pick"]);
    assert.equal(l.code, 0, l.stderr);
    assert.equal(srv.reqs.find((r) => r.path === `${CTX}/agents`).query.pick, "1");
    assert.match(l.stdout, /^1\. \[已接入 额度充足\] 前端-甲 \(gw1\/bot7\)/);
    assert.match(l.stdout, /2\. \[未使用 小额度\] 旧名 .* 已用 5% \(今日额度 3\.8k\/75k\) \[小额度 剩 71\.3k\]/);
    assert.match(l.stdout, /可派 2: 额度充足 1, 小额度或总量未知 1\n/);
    assert.match(l.stdout, /共 5 个: 已接入 2, 空闲 3, 空闲有额度 2, 额度用完 1, 忙 2/);
    const d = await run(dir, srv.base, ["ctx", "dispatch", "auto", "--room", "1", "--name", "后端-乙"]);
    assert.equal(d.code, 0, d.stderr);
    assert.match(d.stderr, /auto 选了 前端-甲 \(gw1\/bot7\) \[已接入 额度充足\]/);
    assert.doesNotMatch(d.stderr, /只剩小额度/);
    const { cid: _c, ...body } = srv.reqs.find((r) => r.path === `${CTX}/dispatch-bridge`).body;
    assert.deepEqual(body, { gateway: "gw1", agentId: "bot7", room: "1", name: "后端-乙", workspace: true });
  } finally {
    await srv.close();
  }
});

test("dispatch auto: 没有可派的退出 1 并给统计", async () => {
  const { srv, dir } = await logged(() => undefined, { agents: [], pick: [], stats: { total: 3, attached: 1, idle: 1, idleWithQuota: 0, quotaOut: 1, busy: 2 } });
  try {
    const d = await run(dir, srv.base, ["ctx", "dispatch", "auto", "--room", "1", "--name", "后端-乙"]);
    assert.equal(d.code, 1);
    assert.match(d.stderr, /没有空闲且已用不超过 85% 的 Agent 可派 \(额度未知的不自动派\) \(共 3 个, 忙 2, 额度用完 1\)/);
    assert.equal(srv.reqs.filter((r) => r.path === `${CTX}/dispatch-bridge`).length, 0);
  } finally {
    await srv.close();
  }
});
