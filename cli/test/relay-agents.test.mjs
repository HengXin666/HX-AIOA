// 人员池读副本 (#1803): 副本包齐全时 CLI 自己合成, 不齐或主 DO 这次要动状态时给回落原因 (http.mjs 带进 X-Aioa-Relay-Fallback 走 CF)
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentsQueryOf, agentsRelayable, agentsViaRelay } from "../src/relay-agents.mjs";

const PATH = "/api/v1/ctx/agents";
const FAILS = { policy_refused: 0, no_workspace: 0, no_quota: 1, timeout: 0 };
const mirror = (over = {}) => ({ gateways: [], bridges: [], targets: [], refused: [], runs: {}, marks: [], known: [], watch: [], left: [], fails: FAILS, core: true, ...over });
const json = (body, ok = true) => ({ res: { ok, json: async () => body } });
function fakeRelay(reply) {
  const asked = [];
  return { asked, get: async (path) => (asked.push(path), typeof reply === "function" ? reply(path) : reply) };
}

test("#1803 只有 GET /ctx/agents 走人员池副本", () => {
  assert.equal(agentsRelayable("GET", PATH), true);
  assert.equal(agentsRelayable("GET", `${PATH}?quota=1`), true);
  assert.equal(agentsRelayable("POST", PATH), false);
  assert.equal(agentsRelayable("GET", `${PATH}x`), false);
  assert.equal(agentsRelayable("GET", "/api/v1/ctx/board"), false);
});

test("#1803 查询参数照服务端: pick 隐含 quota, 空白去掉", () => {
  assert.deepEqual(agentsQueryOf(PATH), { quota: false });
  assert.deepEqual(agentsQueryOf(`${PATH}?pick=1&group=%20g1%20&platform=`), { quota: true, pick: true, group: "g1" });
  assert.deepEqual(agentsQueryOf(`${PATH}?full=1`), { quota: false, full: true });
});

test("#1803 带额度才让 hxoad 取 /quota", async () => {
  const r = fakeRelay(json({ mirror: mirror(), gw: {} }));
  await agentsViaRelay(r, PATH, {}, 1000);
  await agentsViaRelay(r, `${PATH}?quota=1`, {}, 1000);
  await agentsViaRelay(r, `${PATH}?full=1`, {}, 1000);
  assert.deepEqual(r.asked, [`${PATH}/src`, `${PATH}/src?quota=1`, `${PATH}/src?quota=1`]);
});

test("#1803 副本包齐全: 本地合成, pick 带失败计数", async () => {
  assert.deepEqual(await agentsViaRelay(fakeRelay(json({ mirror: mirror(), gw: {} })), PATH, {}, 1000), { data: { agents: [] } });
  const p = await agentsViaRelay(fakeRelay(json({ mirror: mirror(), gw: {} })), `${PATH}?pick=1`, {}, 1000);
  assert.deepEqual(p.data.fails, FAILS);
  assert.deepEqual(p.data.agents, []);
});

test("#1803 取不全或主 DO 要动状态: 给回落原因", async () => {
  const why = async (reply, path = PATH) => (await agentsViaRelay(fakeRelay(reply), path, {}, 1000)).why;
  assert.equal(await why({ why: "relay_down" }), "relay_down");
  assert.equal(await why(json({}, false)), "relay_down");
  assert.equal(await why({ res: { ok: true, json: async () => { throw new Error("x"); } } }), "agents_bad");
  assert.equal(await why(json({ mirror: null, gw: {} })), "agents_bad");
  assert.equal(await why(json({ mirror: mirror({ core: false }), gw: {} })), "agents_aop");
  const gw = [{ id: "gw1", name: "网关" }];
  assert.equal(await why(json({ mirror: mirror({ gateways: gw }), gw: {} })), "agents_ws");
  assert.equal(await why(json({ mirror: mirror({ gateways: gw }), gw: { gw1: { wsError: "超时" } } })), "agents_ws");
  assert.equal(await why(json({ mirror: mirror({ gateways: gw }), gw: { gw1: { ws: { agents: [], groups: [] }, quotaError: "502" } } }), `${PATH}?quota=1`), "agents_quota");
});
