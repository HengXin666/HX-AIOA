// #1837: ctx sub / dispatch --confirm / ask --wait 有读副本时先长轮询 hxoad, 主 DO 上 0 条流 WS; 输出与走 CF WS 逐条相同, 副本答不了当次回落并带原因与调用方
import assert from "node:assert/strict";
import { test } from "node:test";
import { streamWait } from "../src/ctx-watch.mjs";
import { waitReply } from "../src/ctx-dispatch.mjs";
import { viaRelayAsk } from "../src/relay-wait.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const RELAY = "/v1/aioa/ctx";
const TOKEN = "hxc_t";
const HIT = { "X-Aioa-Relay": "hit" };
const ME = { id: "ctx_ab12", name: "调度", scope: { kind: "workspace", id: "w:1" }, perms: ["read", "send", "dispatch"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const op = (seq, state, agent = "ctx_bz", agentName = "白泽") => ({ kind: "op_state", op: "dispatch", seq, room: "g1", agent, agentName, state, ts: seq, text: `[派活] ${agentName} #${seq} ${state}` });
const THREAD = { seq: 7001, room: "g1", agents: [{ id: "ctx_bz", name: "白泽" }], replies: [{ seq: 7002, from: "ctx:ctx_bz", name: "白泽", kind: "text", text: "做完了, PR #9" }] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hubWs = (hub) => hub.reqs.filter((r) => r.method === "WS");

async function setup(relayHandler, hubExtra = () => undefined) {
  const relay = await fakeServer(async (r) => (r.path === `${RELAY}/turn/7001` ? { json: THREAD, headers: HIT } : relayHandler(r)));
  const hub = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path === `${CTX}/relay`) return { json: { hosts: [{ name: "vps", base: relay.base }], ttlS: 86_400 } };
    return hubExtra(r);
  }, { ws: true });
  const dir = home();
  const l = await run(dir, hub.base, ["ctx", "login", hub.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  return { relay, hub, dir, close: () => Promise.all([relay.close(), hub.close()]) };
}

test("ctx sub 走副本: 快照与帧同 WS 的输出逐条相同, 主 DO 上 0 条 WS; 过滤只带 agent", async () => {
  const s = await setup(async (r) => {
    if (r.path !== `${RELAY}/ops`) return undefined;
    if (!r.query.cursor) return { json: { snap: [op(7001, "delivered")], ops: [], cursor: "1.4" }, headers: HIT };
    await sleep(300);
    return { json: { ops: [op(7001, "done")], cursor: "1.5" }, headers: HIT };
  });
  try {
    const r = await run(s.dir, s.hub.base, ["ctx", "sub", "白泽", "--timeout", "20"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "[派活] 白泽 #7001 done\n  #7002 做完了, PR #9\n");
    assert.match(r.stderr, /在跑: 白泽 #7001 \(delivered\)/);
    assert.equal(hubWs(s.hub).length, 0);
    const ops = s.relay.reqs.filter((q) => q.path === `${RELAY}/ops`);
    assert.deepEqual(ops.map((q) => q.query), [{ agent: "白泽", wait: "0" }, { agent: "白泽", cursor: "1.4", wait: "55" }]);
  } finally {
    await s.close();
  }
});

test("ctx sub 走副本: relay 重连过 (代号变了) 回的快照里没了就是断线期间落定 (settled), 同 WS 语义", async () => {
  const s = await setup(async (r) => {
    if (r.path !== `${RELAY}/ops`) return undefined;
    if (!r.query.cursor) return { json: { snap: [op(7001, "forwarded")], ops: [], cursor: "1.4" }, headers: HIT };
    await sleep(100);
    return { json: { snap: [], ops: [], cursor: "2.9" }, headers: HIT };
  });
  try {
    const r = await run(s.dir, s.hub.base, ["ctx", "sub", "白泽", "--json", "--timeout", "20"]);
    assert.equal(r.code, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.deepEqual([o.seq, o.state, o.replies[0].text], [7001, "settled", "做完了, PR #9"]);
  } finally {
    await s.close();
  }
});

test("ctx sub 副本答不了 (relay_filter): 当次开 CF 的 WS, 带回落原因与调用方 sub", async () => {
  const s = await setup((r) => (r.path === `${RELAY}/ops` ? { status: 409, json: { ok: false, code: "relay_filter" }, headers: HIT } : undefined));
  s.hub.srv.on("ws", () => {
    setTimeout(() => (s.hub.push({ t: "ctx_stream_hello", cursor: 9, head: 9, filter: {}, heartbeatS: 30 }), s.hub.push({ t: "ctx_op_snap", ops: [op(7001, "delivered")], ts: 1 })), 50);
    setTimeout(() => s.hub.push({ t: "ctx_op", event: op(7001, "done") }), 300);
  });
  try {
    const r = await run(s.dir, s.hub.base, ["ctx", "sub", "白泽", "--timeout", "20"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "[派活] 白泽 #7001 done\n  #7002 做完了, PR #9\n");
    const ws = hubWs(s.hub);
    assert.equal(ws.length, 1);
    assert.equal(ws[0].headers["x-aioa-relay-fallback"], "relay_filter");
    assert.equal(ws[0].headers["x-aioa-caller"], "sub");
  } finally {
    await s.close();
  }
});

/** 假副本: path 前缀到回应 (函数, 拿到请求的 signal); usable 恒真。 */
function fakeRelay(route) {
  const calls = [];
  return {
    calls,
    usable: async () => true,
    get: async (path, _h, _t, _f, signal) => {
      calls.push({ path, signal });
      for (const [pre, fn] of route) if (path.startsWith(pre)) return fn(path, signal);
      return { why: "relay_not_found" };
    },
  };
}
const ok = (body) => ({ res: new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }) });
const hang = (signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve({ why: "stop" }), { once: true }));

test("dispatch --confirm 走副本: 消息流与操作状态两条长轮询同时挂; failed 帧马上结束并中止另一条; ops 只带 room", async () => {
  const relay = fakeRelay([
    [`${CTX}/stream`, (_p, signal) => hang(signal)],
    [`${CTX}/ops`, async (p) => (p.includes("cursor=") ? (await sleep(50), ok({ ops: [{ ...op(7001, "failed"), agent: "ctx_new" }], cursor: "1.2" })) : ok({ snap: [], ops: [], cursor: "1.1" }))],
  ]);
  let failed;
  const r = await streamWait(
    { key: TOKEN, server: "http://127.0.0.1:1", relay },
    { cursor: 10, filters: { room: "g1", topic: "7" }, deadline: Date.now() + 10_000, pick: () => true, caller: "confirm", onOp: (o, ctl) => o.state === "failed" && ((failed = o), ctl.stop()) },
  );
  assert.equal(failed?.agent, "ctx_new");
  assert.deepEqual(r.events, []);
  assert.ok(relay.calls.find((c) => c.path.startsWith(`${CTX}/stream`)).signal.aborted, "消息那一路被中止, 不挂满 55 秒");
  const q = new URLSearchParams(relay.calls.find((c) => c.path.startsWith(`${CTX}/ops`)).path.split("?")[1]);
  assert.deepEqual(Object.fromEntries(q), { room: "g1", wait: "0" });
});

test("dispatch --confirm 走副本: 报到消息到了就结束, 操作状态那一路随之中止", async () => {
  const relay = fakeRelay([
    [`${CTX}/stream`, async () => (await sleep(30), ok({ events: [{ cursor: 11, seq: 11, from: "ctx:ctx_new", fromName: "新" }], cursor: 11, head: 11 }))],
    [`${CTX}/ops`, (p, signal) => (p.includes("cursor=") ? hang(signal) : ok({ snap: [], ops: [], cursor: "1.1" }))],
  ]);
  const r = await streamWait({ key: TOKEN, server: "http://127.0.0.1:1", relay }, { cursor: 10, filters: { room: "g1" }, deadline: Date.now() + 10_000, pick: (e) => e.from === "ctx:ctx_new", onOp: () => {} });
  assert.deepEqual(r.events.map((e) => e.seq), [11]);
  assert.ok(relay.calls.filter((c) => c.path.startsWith(`${CTX}/ops`)).at(-1).signal.aborted);
});

test("ask --wait 走副本: 先去 CF 对账一次, 回复到帧数涨了再取, 回复到即返回; 不开 WS", async () => {
  let n = 0;
  const relay = fakeRelay([[`${CTX}/dispatch/`, async () => (await sleep(30), ok({ asked: true, n: 1, gen: 3 }))]]);
  const io = { call: async () => (n++ ? { pending: false, replies: ["好"] } : { pending: true, replies: [] }), ws: () => assert.fail("不该开 WS"), relay: viaRelayAsk };
  const r = await waitReply({ key: TOKEN, server: "http://127.0.0.1:1", relay }, "hark_m1", 10, io);
  assert.deepEqual(r, { pending: false, replies: ["好"] });
  assert.equal(n, 2);
  assert.match(relay.calls[0].path, /\/dispatch\/hark_m1\?wait=10&n=0$/);
});

test("ask --wait 副本答不了: 当次开 CF 的 WS (带原因与调用方 ask); 到点照旧再取一次回 pending", async () => {
  const relay = fakeRelay([[`${CTX}/dispatch/`, async () => ({ why: "relay_filter" })]]);
  let opts;
  const io = { call: async () => ({ pending: true }), ws: async (_p, _st, _f, on) => ((opts = on), on.onHello({ ask: true }), "stop"), relay: viaRelayAsk };
  const r = await waitReply({ key: TOKEN, server: "http://127.0.0.1:1", relay }, "m1", 1, io);
  assert.equal(r.pending, true);
  assert.deepEqual([opts.why, opts.caller], ["relay_filter", "ask"]);
  const t = fakeRelay([[`${CTX}/dispatch/`, async () => (await sleep(1100), ok({ asked: false, n: 0, gen: 1 }))]]);
  let calls = 0;
  const r2 = await waitReply({ key: TOKEN, server: "http://127.0.0.1:1", relay: t }, "m1", 1, { call: async () => (calls++, { pending: true }), ws: () => assert.fail("不该开 WS"), relay: viaRelayAsk });
  assert.equal(r2.pending, true);
  assert.equal(calls, 2, "开头对账一次, 到点再取一次");
});
