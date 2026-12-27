// VPS 读副本 (#1409): 巡检一轮 (listen 一次 + 看板 + 议题列表) 副本在线时对 Hub 读路径 0 请求; 副本断开回落 CF 照样收到触发; 404 记下 6 小时不再试
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const RELAY = "/v1/aioa/ctx";
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", id: "g1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const msg = (seq, text) => ({ seq, ts: 1, room: "g1", from: "u:1", name: "恒心", kind: "text", text });
const PACKET = { trigger: msg(4512, "@Codex 你来看看"), chain: [], context: [], cursor: 4512 };
const BOARD = { items: [{ id: "b1", title: "迁监听", state: "doing", lead: "Codex", leadId: "ctx_ab12", mine: true }] };
const TOPICS = { topics: [{ id: 7, room: "g1", title: "读副本", status: "open", count: 3, last: 1 }], hidden: 0 };
// 巡检读的路径: 这些打到 Hub 就算没省下
const READ_PATHS = ["listen", "stream", "board", "topics", "bridges", "messages"].map((x) => `${CTX}/${x}`);
const hubReads = (hub) => hub.reqs.filter((r) => (r.method === "GET" || r.method === "WS") && READ_PATHS.includes(r.path));
const HIT = { "X-Aioa-Relay": "hit" };

function relayServer() {
  return fakeServer((r) => {
    if (r.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: "缺令牌" }, headers: HIT };
    if (r.path === `${RELAY}/listen`) return { json: PACKET, headers: HIT };
    if (r.path === `${RELAY}/board`) return { json: BOARD, headers: HIT };
    if (r.path === `${RELAY}/topics` && r.query.room === "g1") return { json: TOPICS, headers: HIT };
    return undefined;
  });
}

async function hubWith(relayBase, extra = () => undefined) {
  const hub = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path === `${CTX}/relay`) return { json: { hosts: relayBase ? [{ name: "vps", base: relayBase }] : [], ttlS: 86_400 } };
    return extra(r);
  }, { ws: true });
  const dir = home();
  const l = await run(dir, hub.base, ["ctx", "login", hub.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  return { hub, dir };
}

async function patrol(dir, base) {
  const l = await run(dir, base, ["ctx", "listen", "--json", "--timeout", "10"]);
  assert.equal(l.code, 0, l.stderr);
  assert.equal(JSON.parse(l.stdout).trigger.seq, 4512);
  const b = await run(dir, base, ["ctx", "board", "--json"]);
  assert.equal(b.code, 0, b.stderr);
  assert.deepEqual(JSON.parse(b.stdout).items.map((x) => x.id), ["b1"]);
  const t = await run(dir, base, ["ctx", "topics", "g1", "--json"]);
  assert.equal(t.code, 0, t.stderr);
  assert.deepEqual(JSON.parse(t.stdout).topics.map((x) => x.id), [7]);
}

test("副本在线: 巡检一轮 (listen + 看板 + 议题) 对 Hub 读路径 0 请求, 直连谁只问一次; 两轮都是", async () => {
  const relay = await relayServer();
  const { hub, dir } = await hubWith(relay.base);
  try {
    await patrol(dir, hub.base);
    await patrol(dir, hub.base);
    // 省下的量: 改前每轮 listen WS 1 + 文本渲染/推游标 GET + 看板 1 + 议题 1, 改后 0
    assert.equal(hubReads(hub).length, 0);
    assert.equal(hub.reqs.filter((r) => r.path === `${CTX}/relay`).length, 1);
    assert.deepEqual(relay.reqs.map((r) => r.path), [`${RELAY}/listen`, `${RELAY}/board`, `${RELAY}/topics`, `${RELAY}/listen`, `${RELAY}/board`, `${RELAY}/topics`]);
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4512);
  } finally {
    await relay.close();
    await hub.close();
  }
});

test("副本断开: 当次回落 CF 现有接口并收到触发, 看板议题照旧读 Hub", async () => {
  const relay = await relayServer();
  const dead = relay.base;
  await relay.close();
  const { hub, dir } = await hubWith(dead, (r) => {
    if (r.path === `${CTX}/listen`) return { json: PACKET };
    if (r.path === `${CTX}/board`) return { json: BOARD };
    if (r.path === `${CTX}/topics`) return { json: TOPICS };
    return undefined;
  });
  try {
    await patrol(dir, hub.base);
    assert.deepEqual([...new Set(hubReads(hub).map((r) => r.path))], [`${CTX}/listen`, `${CTX}/board`, `${CTX}/topics`]);
  } finally {
    await hub.close();
  }
});

test("没有副本接口 (404 且不带副本头): 记下这台, 6 小时内直接读 Hub; 没有主机全走 Hub", async () => {
  const bare = await fakeServer(() => undefined);
  const { hub, dir } = await hubWith(bare.base, (r) => (r.path === `${CTX}/board` ? { json: BOARD } : undefined));
  try {
    for (let i = 0; i < 2; i++) assert.equal((await run(dir, hub.base, ["ctx", "board", "--json"])).code, 0);
    assert.equal(bare.reqs.length, 1);
    assert.equal(hubReads(hub).length, 2);
    assert.ok(readJsonFile(join(dir, "ctx-state.json")).profiles.default.relay.miss[bare.base] > 0);
  } finally {
    await bare.close();
    await hub.close();
  }
});

// #1744: 回合结果, 引用链, 合并转发也先读副本; 旧 hxoad 没有这几个接口 (带副本头的 404 relay_not_found) 只这一次回落, 不拉黑
test("副本在线: ctx thread / bundle 读副本, 旧副本 relay_not_found 当次回落 CF", async () => {
  const thread = { root: msg(4510, "根"), chain: [], replies: [msg(4511, "回")], around: [] };
  const relay = await fakeServer((r) => {
    if (r.path === `${RELAY}/thread/4510`) return { json: thread, headers: HIT };
    if (r.path === `${RELAY}/bundle/4600`) return { status: 404, json: { ok: false, code: "relay_not_found", error: "x" }, headers: { "X-Aioa-Relay": "miss" } };
    return undefined;
  });
  const { hub, dir } = await hubWith(relay.base, (r) => (r.path === `${CTX}/bundle/4600` ? { json: { seq: 4600, count: 0, messages: [] } } : undefined));
  try {
    const t = await run(dir, hub.base, ["ctx", "thread", "4510", "--json"]);
    assert.equal(t.code, 0, t.stderr);
    assert.equal(JSON.parse(t.stdout).replies[0].seq, 4511);
    const b = await run(dir, hub.base, ["ctx", "bundle", "4600", "--json"]);
    assert.equal(b.code, 0, b.stderr);
    assert.deepEqual(hub.reqs.filter((r) => r.path === `${CTX}/thread/4510`), []);
    const fb = hub.reqs.find((r) => r.path === `${CTX}/bundle/4600`);
    assert.equal(fb?.headers["x-aioa-relay-fallback"], "relay_not_found");
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.relay.miss?.[relay.base], undefined);
  } finally {
    await relay.close();
    await hub.close();
  }
});

// #21337: 搜索, 单个议题, 带过滤的流 (ctx await) 也先读副本; 副本答不了回落 CF 时带上原因, CF 计量里看得到
test("副本在线: 搜索, 单个议题与 ctx await 对 Hub 读路径 0 请求", async () => {
  const reply = { cursor: 4520, seq: 4520, ts: 1, room: "g1", from: "u:2", fromName: "乙", kind: "text", text: "好了" };
  const relay = await fakeServer((r) => {
    if (r.path === `${RELAY}/search` && r.query.q === "部署") return { text: "# g1\n#4510 恒心: 部署完了", headers: HIT };
    if (r.path === `${RELAY}/topics/7`) return { json: { topic: TOPICS.topics[0], messages: [] }, headers: HIT };
    if (r.path === `${RELAY}/stream` && r.query.room === "g1" && r.query.cursor === "4512") return { json: { events: [reply], cursor: 4520, head: 4520 }, headers: HIT };
    if (r.path === `${RELAY}/me`) return { json: ME, headers: HIT };
    return undefined;
  });
  const { hub, dir } = await hubWith(relay.base);
  try {
    const s = await run(dir, hub.base, ["ctx", "search", "部署"]);
    assert.equal(s.code, 0, s.stderr);
    assert.match(s.stdout, /部署完了/);
    const t = await run(dir, hub.base, ["ctx", "topic", "7", "--json"]);
    assert.equal(t.code, 0, t.stderr);
    const a = await run(dir, hub.base, ["ctx", "await", "g1", "--after", "4512", "--timeout", "10"]);
    assert.equal(a.code, 0, a.stderr);
    assert.match(a.stdout, /#4520 乙: 好了/);
    const cf = hub.reqs.filter((r) => r.method === "WS" || /\/ctx\/(search|topics\/7|stream)$/.test(r.path) || (r.path === `${CTX}/me` && r !== hub.reqs.find((x) => x.path === `${CTX}/me`)));
    assert.deepEqual(cf, []);
  } finally {
    await relay.close();
    await hub.close();
  }
});

test("副本答不了: 回落 CF 带原因 (副本的 code / 连不上); ctx await 改开 WS 时也带", async () => {
  const relay = await fakeServer((r) => {
    if (r.path === `${RELAY}/stream`) return { status: 409, json: { ok: false, code: "relay_cut", error: "有切面" } };
    if (r.path === `${RELAY}/search`) return { status: 409, json: { ok: false, code: "relay_stale", error: "x" } };
    if (r.path === `${RELAY}/me`) return { json: ME, headers: HIT };
    return undefined;
  });
  const { hub, dir } = await hubWith(relay.base, (r) => (r.path === `${CTX}/search` ? { text: "# g1\n#1 a: b" } : undefined));
  hub.srv.on("ws", (sock) => setTimeout(() => sock.destroy(), 50));
  try {
    assert.equal((await run(dir, hub.base, ["ctx", "search", "部署"])).code, 0);
    await run(dir, hub.base, ["ctx", "await", "g1", "--after", "4512", "--timeout", "1"]);
    const why = (p, m = "GET") => hub.reqs.find((r) => r.path === p && r.method === m)?.headers["x-aioa-relay-fallback"];
    assert.equal(why(`${CTX}/search`), "relay_stale");
    assert.equal(why(`${CTX}/stream`, "WS"), "relay_cut");
  } finally {
    await relay.close();
    await hub.close();
  }
});

// #1678: 副本连得上但答不了 (上游没连上 / 不认这把令牌): 不再每次启动都重问直连谁, 这台 10 分钟内不试, 读直接走 Hub 并记回落原因 backoff
test("副本答 relay_down / relay_unauthorized: 跨进程跳过期间不再撞副本 (relay_down 60 秒, unauthorized 10 分钟), 直连谁不重问; 回落带 backoff", async () => {
  for (const [status, code] of [[503, "relay_down"], [401, "relay_unauthorized"]]) {
    const relay = await fakeServer(() => ({ status, json: { ok: false, code, error: "x" }, headers: HIT }));
    const { hub, dir } = await hubWith(relay.base, (r) => (r.path === `${CTX}/board` ? { json: BOARD } : undefined));
    try {
      for (let i = 0; i < 3; i++) assert.equal((await run(dir, hub.base, ["ctx", "board", "--json"])).code, 0);
      assert.equal(relay.reqs.length, 1, `${code}: 只撞一次副本`);
      assert.equal(hub.reqs.filter((r) => r.path === `${CTX}/relay`).length, 1, `${code}: 直连谁只问一次`);
      const whys = hub.reqs.filter((r) => r.path === `${CTX}/board`).map((r) => r.headers["x-aioa-relay-fallback"]);
      assert.deepEqual(whys, [code, "backoff", "backoff"]);
    } finally {
      await relay.close();
      await hub.close();
    }
  }
});

// #1922: 答成过的副本又答 relay_down (Hub 部署重连) 只跳 60 秒; #2054 起没答成过的也只跳 60 秒, relay_unauthorized 不变
test("副本答 relay_down: 只跳 60 秒, 跳过期后再试副本; relay_unauthorized 仍 10 分钟", async () => {
  let down = false;
  const relay = await fakeServer(() => (down ? { status: 503, json: { ok: false, code: "relay_down", error: "x" }, headers: HIT } : { json: BOARD, headers: HIT }));
  const { hub, dir } = await hubWith(relay.base, (r) => (r.path === `${CTX}/board` ? { json: BOARD } : undefined));
  const file = join(dir, "ctx-state.json");
  const skipLeft = () => readJsonFile(file).profiles.default.relay.skip[relay.base] - Date.now();
  try {
    assert.equal((await run(dir, hub.base, ["ctx", "board", "--json"])).code, 0);
    assert.ok(readJsonFile(file).profiles.default.relay.ok[relay.base] > 0, "答成时刻记进本档");
    down = true;
    for (let i = 0; i < 2; i++) assert.equal((await run(dir, hub.base, ["ctx", "board", "--json"])).code, 0);
    assert.equal(relay.reqs.length, 2, "跳过期间不撞副本");
    const left = skipLeft();
    assert.ok(left > 0 && left <= 60_000, `只跳 60 秒, 剩 ${left}`);
    const whys = hub.reqs.filter((r) => r.path === `${CTX}/board`).map((r) => r.headers["x-aioa-relay-fallback"]);
    assert.deepEqual(whys, ["relay_down", "backoff"]);
    // 跳过到期: 下一次再试副本, 副本好了就读副本
    const c = readJsonFile(file);
    c.profiles.default.relay.skip[relay.base] = Date.now() - 1;
    writeFileSync(file, JSON.stringify(c));
    down = false;
    assert.equal((await run(dir, hub.base, ["ctx", "board", "--json"])).code, 0);
    assert.equal(relay.reqs.length, 3);
    assert.equal(hub.reqs.filter((r) => r.path === `${CTX}/board`).length, 2);
  } finally {
    await relay.close();
    await hub.close();
  }
  for (const [status, code] of [[503, "relay_down"], [401, "relay_unauthorized"]]) {
    const never = await fakeServer(() => ({ status, json: { ok: false, code, error: "x" }, headers: HIT }));
    const h = await hubWith(never.base, (r) => (r.path === `${CTX}/board` ? { json: BOARD } : undefined));
    try {
      assert.equal((await run(h.dir, h.hub.base, ["ctx", "board", "--json"])).code, 0);
      const left = readJsonFile(join(h.dir, "ctx-state.json")).profiles.default.relay.skip[never.base] - Date.now();
      // #2054: relay_down 没答成过也只跳 60 秒 (原 10 分钟, 其间读全进主 Hub); relay_unauthorized 仍 10 分钟
      if (code === "relay_down") assert.ok(left > 0 && left <= 60_000, `${code}: 没答成过也只跳 60 秒, 剩 ${left}`);
      else assert.ok(left > 9 * 60_000, `${code}: 仍 10 分钟, 剩 ${left}`);
    } finally {
      await never.close();
      await h.hub.close();
    }
  }
});

// 群议题 #22727: ctx/me 也先读副本 (ctx await 用存档 id 不问 me 归 #1722); 旧副本没有 ctx/me 只当次回落
const hubMe = (hub) => hub.reqs.filter((r) => r.method === "GET" && r.path === `${CTX}/me`);

test("副本命中 ctx/me: login 之后 ctx me 两次, Hub 上 0 次 ctx/me", async () => {
  const relay = await fakeServer((r) => (r.path === `${RELAY}/me` ? { json: { ...ME, head: 4600 }, headers: HIT } : undefined));
  const { hub, dir } = await hubWith(relay.base);
  try {
    const login = hubMe(hub).length;
    for (let i = 0; i < 2; i++) {
      const m = await run(dir, hub.base, ["ctx", "me", "--json"]);
      assert.equal(m.code, 0, m.stderr);
      assert.equal(JSON.parse(m.stdout).head, 4600);
    }
    assert.equal(login, 1, "login 直问 CF 一次");
    assert.equal(hubMe(hub).length, login);
    assert.equal(relay.reqs.filter((r) => r.path === `${RELAY}/me`).length, 2);
  } finally {
    await relay.close();
    await hub.close();
  }
});

test("旧副本没有 ctx/me (带副本头的 404 relay_not_found): 当次回落 CF 带原因, 不拉黑这台, 看板照读副本", async () => {
  const relay = await fakeServer((r) => {
    if (r.path === `${RELAY}/me`) return { status: 404, json: { ok: false, code: "relay_not_found", error: "这个接口没有读副本" }, headers: { "X-Aioa-Relay": "miss" } };
    if (r.path === `${RELAY}/board`) return { json: BOARD, headers: HIT };
    return undefined;
  });
  const { hub, dir } = await hubWith(relay.base);
  try {
    const m = await run(dir, hub.base, ["ctx", "me", "--json"]);
    assert.equal(m.code, 0, m.stderr);
    assert.equal(JSON.parse(m.stdout).id, ME.id);
    assert.equal(hubMe(hub).at(-1).headers["x-aioa-relay-fallback"], "relay_not_found");
    const b = await run(dir, hub.base, ["ctx", "board", "--json"]);
    assert.equal(b.code, 0, b.stderr);
    assert.equal(hubReads(hub).length, 0, "看板照读副本");
    const relayState = readJsonFile(join(dir, "ctx-state.json")).profiles.default.relay;
    assert.equal(relayState.miss?.[relay.base], undefined);
    assert.equal(relayState.skip?.[relay.base], undefined);
  } finally {
    await relay.close();
    await hub.close();
  }
});
