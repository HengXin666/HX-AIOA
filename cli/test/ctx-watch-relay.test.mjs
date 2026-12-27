// #1922: ctx watch 有读副本时消息流与操作状态都先长轮询 hxoad, 主 DO 上 0 条流 WS; 输出与 WS 路径逐条相同; 副本答不了当次开 CF WS 带原因与调用方 watch
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const RELAY = "/v1/aioa/ctx";
const TOKEN = "hxc_t";
const HIT = { "X-Aioa-Relay": "hit" };
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "user" }, perms: ["read", "listen"], triggers: ["mention"], expires: 1_800_000_000_000, head: 0 };
const evt = (cursor, room, text) => ({ cursor, room, roomTitle: "产研群", seq: 100 + cursor, from: "u:1", fromName: "恒心", text, mentionsMe: false, kind: "text", ts: 1_700_000_000_000 + cursor });
const op = (seq, state) => ({ kind: "op_state", op: "dispatch", seq, room: "g1", agent: "ctx_bz", agentName: "白泽", state, ts: seq, text: `[派活] 白泽 #${seq} ${state}` });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = (s) => s.split("\n").filter(Boolean).map((l) => JSON.parse(l));
const hubWs = (hub) => hub.reqs.filter((r) => r.method === "WS");

async function setup(relayHandler) {
  const relay = await fakeServer(relayHandler);
  const hub = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path === `${CTX}/relay`) return { json: { hosts: [{ name: "vps", base: relay.base }], ttlS: 86_400 } };
    return undefined;
  }, { ws: true });
  const dir = home();
  const l = await run(dir, hub.base, ["ctx", "login", hub.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  return { relay, hub, dir, close: () => Promise.all([relay.close(), hub.close()]) };
}

test("ctx watch 走副本: 第一次从现在开始先不等拿起点, 消息与操作状态各一行 NDJSON, Hub 上 0 条 WS, 游标存好", async () => {
  let sentEv = false;
  let sentOp = false;
  const s = await setup(async (r) => {
    if (r.path === `${RELAY}/stream`) {
      if (r.query.cursor === undefined) return { json: { events: [], cursor: 5, head: 5 }, headers: HIT };
      await sleep(200);
      if (!sentEv && r.query.cursor === "5") return (sentEv = true), { json: { events: [evt(6, "g1", "副本里的")], cursor: 6, head: 6 }, headers: HIT };
      return { json: { events: [], cursor: Number(r.query.cursor), head: Number(r.query.cursor) }, headers: HIT };
    }
    if (r.path === `${RELAY}/ops`) {
      if (!r.query.cursor) return { json: { snap: [op(7001, "forwarded")], ops: [], cursor: "1.1" }, headers: HIT };
      await sleep(300);
      if (!sentOp) return (sentOp = true), { json: { ops: [op(7001, "done")], cursor: "1.2" }, headers: HIT };
      return { json: { ops: [], cursor: r.query.cursor }, headers: HIT };
    }
    return undefined;
  });
  try {
    const r = await run(s.dir, s.hub.base, ["ctx", "watch", "--timeout", "3"]);
    assert.equal(r.code, 2, r.stderr);
    const out = lines(r.stdout);
    assert.deepEqual(out.map((x) => x.text).sort(), ["[派活] 白泽 #7001 done", "副本里的"]);
    assert.ok(out.some((x) => x.cursor === 6 && x.seq === 106 && x.room === "g1"));
    assert.ok(out.some((x) => x.kind === "op_state" && x.state === "done"));
    assert.equal(hubWs(s.hub).length, 0, "主 DO 上 0 条流 WS");
    const streams = s.relay.reqs.filter((q) => q.path === `${RELAY}/stream`);
    assert.deepEqual(streams[0].query, { wait: "0" });
    assert.deepEqual(streams[1].query, { cursor: "5", wait: "55" });
    assert.equal(readJsonFile(join(s.dir, "ctx-state.json")).profiles.default.watchCursor, 6);
    assert.match(r.stderr, /\[派活\] 白泽 #7001 done/);
  } finally {
    await s.close();
  }
});

test("ctx watch 带过滤走副本: 过滤原样交给副本, 操作状态只带 room", async () => {
  const s = await setup(async (r) => {
    await sleep(100);
    if (r.path === `${RELAY}/stream`) return { json: { events: [], cursor: 9, head: 9 }, headers: HIT };
    if (r.path === `${RELAY}/ops`) return { json: { ops: [], cursor: "1.1" }, headers: HIT };
    return undefined;
  });
  try {
    const r = await run(s.dir, s.hub.base, ["ctx", "watch", "--room", "g1,g2", "--mention-only", "--cursor", "3", "--timeout", "2"]);
    assert.equal(r.code, 2, r.stderr);
    const st = s.relay.reqs.find((q) => q.path === `${RELAY}/stream`);
    assert.deepEqual(st.query, { room: "g1,g2", mention: "1", cursor: "3", wait: "55" });
    const ops = s.relay.reqs.filter((q) => q.path === `${RELAY}/ops`);
    assert.deepEqual(ops[0].query, { room: "g1,g2", wait: "0" });
    assert.equal(hubWs(s.hub).length, 0);
  } finally {
    await s.close();
  }
});

test("ctx watch 副本答不了 (relay_filter): 开一条 CF WS 带回落原因与调用方 watch, 输出同 WS", async () => {
  const s = await setup(() => ({ status: 409, json: { ok: false, code: "relay_filter" }, headers: HIT }));
  s.hub.srv.on("ws", () => {
    setTimeout(() => s.hub.push({ t: "ctx_stream_hello", cursor: 9, head: 9, filter: {}, heartbeatS: 30 }), 50);
    setTimeout(() => s.hub.push({ t: "ctx_stream", events: [evt(10, "g1", "WS 里的")], cursor: 10, head: 10 }), 150);
  });
  try {
    const r = await run(s.dir, s.hub.base, ["ctx", "watch", "--cursor", "9", "--timeout", "2"]);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(lines(r.stdout).map((x) => x.text), ["WS 里的"]);
    const ws = hubWs(s.hub);
    assert.equal(ws.length, 1);
    assert.equal(ws[0].headers["x-aioa-relay-fallback"], "relay_filter");
    assert.equal(ws[0].headers["x-aioa-caller"], "watch");
  } finally {
    await s.close();
  }
});

test("ctx watch --exec 走副本: 命令非 0 停下以它退出, 游标不越过失败那条", async () => {
  const s = await setup(async (r) => {
    if (r.path === `${RELAY}/stream`) {
      await sleep(100);
      return { json: { events: [evt(4, "g1", "一"), evt(5, "g1", "二")], cursor: 5, head: 5 }, headers: HIT };
    }
    if (r.path === `${RELAY}/ops`) {
      await sleep(r.query.cursor ? 2000 : 0);
      return { json: { ops: [], cursor: "1.1" }, headers: HIT };
    }
    return undefined;
  });
  try {
    const r = await run(s.dir, s.hub.base, ["ctx", "watch", "--cursor", "3", "--timeout", "10", "--exec", 'read l; case "$l" in *二*) exit 7;; esac']);
    assert.equal(r.code, 7, r.stderr);
    assert.equal(readJsonFile(join(s.dir, "ctx-state.json")).profiles.default.watchCursor, 4);
    assert.equal(hubWs(s.hub).length, 0);
  } finally {
    await s.close();
  }
});
