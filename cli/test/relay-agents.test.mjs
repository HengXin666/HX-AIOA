// 人员池读副本 (#1803): 副本包合成, 该补读时先让 hxoad 补读再合成, 主 DO 要做副本做不了的事时回落并带原因
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentsQueryOf, agentsRelayable, agentsViaRelay } from "../src/relay-agents.mjs";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const ws = { ok: true, workspace: { groups: [{ id: "aioa", name: "AIOA使用中" }, { id: "idle", name: "未使用" }], bots: [{ id: "bot1", name: "助理", groupId: "aioa", activeAccountId: "a1" }, { id: "bot2", name: "写手", groupId: "aioa", activeAccountId: "a2" }], accounts: { a1: { id: "a1", handle: "one@x.com" }, a2: { id: "a2", handle: "two@x.com" } } } };
const reading = (accountId, used) => ({ accountId, meters: [{ id: "daily", label: "日额度", used, limit: 100, unit: "count" }] });
const book = (rows, off = NOW + HOUR) => ({ gateway: "g1", rows, fails: [], tried: [], off, next: [] });
const mirror = (books) => ({ gateways: [{ id: "g1", name: "VPS" }], bridges: [], targets: [], refused: [], runs: {}, marks: [], books, fails: { busy: 0, refused: 0, quota: 0, error: 0 }, core: true });
const json = (body) => ({ res: new Response(JSON.stringify(body), { status: 200 }) });

function relay(src, onFill) {
  const calls = [];
  return {
    calls,
    async get(path) {
      calls.push(path);
      if (path.includes("/agents/src")) return json(src);
      if (path.includes("/agents/fill")) return json(onFill(new URL(path, "http://x").searchParams));
      return { why: "relay_not_found" };
    },
  };
}

test("#1803 只认 GET /ctx/agents; 查询参数同服务端 (pick 隐含 quota)", () => {
  assert.equal(agentsRelayable("GET", "/api/v1/ctx/agents?pick=1"), true);
  assert.equal(agentsRelayable("POST", "/api/v1/ctx/agents"), false);
  assert.equal(agentsRelayable("GET", "/api/v1/ctx/agents/x"), false);
  assert.deepEqual(agentsQueryOf("/api/v1/ctx/agents?pick=1&group=+a+"), { quota: true, pick: true, group: "a" });
});

test("#1803 读数簿齐: 副本一次答, 额度从簿里回填, 带整份熔断说明", async () => {
  const r = relay({ mirror: mirror([book([["a1", NOW - 1000, reading("a1", 10)], ["a2", NOW - 1000, reading("a2", 30)]])]), gw: { g1: { ws } } }, () => assert.fail("不该补读"));
  const out = await agentsViaRelay(r, "/api/v1/ctx/agents?quota=1", {}, 1000, () => NOW);
  assert.deepEqual(out.data.agents.map((a) => [a.agentId, a.quotaLeft]), [["bot1", 90], ["bot2", 70]]);
  assert.equal(out.data.errors[0].gateway, "g1");
  assert.equal(r.calls.length, 1);
});

test("#1803 簿里没有的先让 hxoad 补读, 读到再合成", async () => {
  let asked;
  const r = relay({ mirror: mirror([book([["a1", NOW - 1000, reading("a1", 10)]])]), gw: { g1: { ws } } }, (q) => ((asked = q.getAll("id")), { reads: [{ gateway: "g1", accountId: "a2", q: { accountId: "a2", quota: { dailyUsed: 40, dailyLimit: 100 } }, at: NOW }] }));
  const out = await agentsViaRelay(r, "/api/v1/ctx/agents?quota=1", {}, 1000, () => NOW);
  assert.deepEqual(asked, ["g1:a2"]);
  assert.equal(out.data.agents.find((a) => a.agentId === "bot2").quotaLeft, 60);
});

test("#1803 整份 /quota 没在熔断里, 镜像有切面, 补读取不到: 回落 CF 带原因", async () => {
  const whole = relay({ mirror: mirror([book([], 0)]), gw: { g1: { ws } } }, () => ({ reads: [] }));
  assert.deepEqual(await agentsViaRelay(whole, "/api/v1/ctx/agents?quota=1", {}, 1000, () => NOW), { why: "agents_whole" });
  const aop = relay({ mirror: { ...mirror([book([])]), core: false }, gw: { g1: { ws } } }, () => ({ reads: [] }));
  assert.deepEqual(await agentsViaRelay(aop, "/api/v1/ctx/agents", {}, 1000, () => NOW), { why: "agents_aop" });
  const down = { get: async (p) => (p.includes("/src") ? json({ mirror: mirror([book([])]), gw: { g1: { ws } } }) : { why: "relay_down" }) };
  assert.deepEqual(await agentsViaRelay(down, "/api/v1/ctx/agents?quota=1", {}, 1000, () => NOW), { why: "relay_down" });
  assert.deepEqual(await agentsViaRelay({ get: async () => ({ why: "agents_wait" }) }, "/api/v1/ctx/agents", {}, 1000, () => NOW), { why: "agents_wait" });
});
