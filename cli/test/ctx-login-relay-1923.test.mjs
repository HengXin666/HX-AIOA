// 登录顺带回直连谁 (#1923): 新配置档登录时 ctx/me?relay=1 一次拿回副本主机, 之后读不再单独问 GET /ctx/relay; 旧服务端不带照旧第一次读时问
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const RELAY = "/v1/aioa/ctx";
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", id: "g1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const BOARD = { items: [{ id: "b1", title: "迁监听", state: "doing", lead: "Codex", leadId: "ctx_ab12", mine: true }] };

async function setup(withRelay) {
  const relay = await fakeServer((r) => (r.path === `${RELAY}/board` ? { json: BOARD, headers: { "X-Aioa-Relay": "hit" } } : undefined));
  const hosts = [{ name: "vps", base: relay.base }];
  const hub = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: withRelay && r.query.relay === "1" ? { ...ME, relay: { hosts, ttlS: 86_400 } } : ME };
    if (r.path === `${CTX}/relay`) return { json: { hosts, ttlS: 86_400 } };
    return undefined;
  });
  const dir = home();
  const l = await run(dir, hub.base, ["ctx", "login", hub.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  const b = await run(dir, hub.base, ["ctx", "board", "--json"]);
  assert.equal(b.code, 0, b.stderr);
  assert.deepEqual(JSON.parse(b.stdout).items.map((x) => x.id), ["b1"]);
  return { hub, relay, dir };
}

test("登录顺带回直连谁: 新配置档之后读看板直连副本, 不再单独问 /ctx/relay; 主机存进本档", async () => {
  const { hub, relay, dir } = await setup(true);
  try {
    assert.equal(hub.reqs.filter((r) => r.path === `${CTX}/relay`).length, 0);
    assert.equal(hub.reqs.filter((r) => r.path === `${CTX}/me`).length, 1, "只有登录那一次");
    assert.deepEqual(relay.reqs.map((r) => r.path), [`${RELAY}/board`]);
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.relay.hosts[0].base, relay.base);
  } finally {
    await relay.close();
    await hub.close();
  }
});

test("旧服务端登录不带直连谁: 第一次读照旧问一次 /ctx/relay", async () => {
  const { hub, relay } = await setup(false);
  try {
    assert.equal(hub.reqs.filter((r) => r.path === `${CTX}/relay`).length, 1);
    assert.deepEqual(relay.reqs.map((r) => r.path), [`${RELAY}/board`]);
  } finally {
    await relay.close();
    await hub.close();
  }
});
