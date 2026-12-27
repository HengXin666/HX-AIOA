// hxaioa ctx bridges (#998 片5): 桥接 Agent 监控表与 --json, 合并网关忙闲与额度
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const NOW = 1_800_000_000_000;
const BRIDGES = {
  now: NOW,
  bridges: [
    { id: "ctx_a", name: "网关开发-白泽", gateway: "gw1", agentId: "bot1", room: "1", topic: 7, state: "working", reason: "正在读代码", task: { seq: 4520, at: NOW - 120_000 }, lastActive: NOW - 120_000, expires: 9e15 },
    { id: "ctx_b", name: "写手-乙", gateway: "gw1", agentId: "bot2", room: "1", state: "pending", reason: "接入说明已送达, 还没报到", lastActive: NOW - 3 * 3_600_000, expires: 9e15 },
    { id: "ctx_c", name: "测试-丙", gateway: "gw1", agentId: "bot3", room: "2", state: "idle", lastActive: NOW - 10, expires: 9e15 },
  ],
};
// bot2 满额未用 (quotaFull 是每项都没用, 不是用完); bot3 用完 (quotaLeft 0)
const AGENTS = { agents: [{ gateway: "gw1", agentId: "bot1", name: "白泽", busy: true, quotaLeft: 40 }, { gateway: "gw1", agentId: "bot2", name: "乙", busy: false, quotaLeft: 100, quotaFull: true }, { gateway: "gw1", agentId: "bot3", name: "丙", busy: false, quotaLeft: 0 }] };

async function logged(agents = () => ({ json: AGENTS })) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/bridges` ? { json: BRIDGES } : r.path === `${CTX}/agents` ? agents(r) : undefined));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("ctx bridges: 每个一行, 状态原因, 派活 seq, 最后活动, 网关忙闲额度; 额度用完记异常, 满额未用不算", async () => {
  const { srv, dir } = await logged();
  try {
    const r = await run(dir, srv.base, ["ctx", "bridges"]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), [
      "网关开发-白泽 | 群 1 议题 #7 | 进行中: 正在读代码 | 派活 #4520 | 最后活动 2 分钟前 | 网关 忙 额度剩 40%",
      "写手-乙 | 群 1 | 待确认: 接入说明已送达, 还没报到 | 派活 无 | 最后活动 3 小时前 | 网关 闲 额度剩 100%",
      "测试-丙 | 群 2 | 异常: 额度用完 | 派活 无 | 最后活动 刚刚 | 网关 闲 额度剩 0%",
    ]);
    const j = JSON.parse((await run(dir, srv.base, ["ctx", "bridges", "--json"])).stdout);
    assert.deepEqual(j.bridges.map((b) => [b.id, b.state, b.label]), [["ctx_a", "working", "进行中"], ["ctx_b", "pending", "待确认"], ["ctx_c", "error", "异常"]]);
    assert.equal(j.bridges[1].quotaFull, true);
    assert.equal(j.bridges[1].quotaLeft, 100);
    assert.equal("quotaFull" in j.bridges[2], false);
    assert.equal(j.now, NOW);
  } finally {
    await srv.close();
  }
});

test("ctx bridges: 网关列表取不到照样列, 标 忙闲额度未知, 原因进 stderr", async () => {
  const { srv, dir } = await logged(() => ({ status: 502, json: { error: "网关挂了" } }));
  try {
    const r = await run(dir, srv.base, ["ctx", "bridges"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^网关开发-白泽 \| 群 1 议题 #7 \| 进行中: 正在读代码 \| 派活 #4520 \| 最后活动 2 分钟前 \| 网关 gw1 忙闲额度未知$/m);
    assert.match(r.stderr, /忙闲额度未知: 502/);
  } finally {
    await srv.close();
  }
});

// #1033 片5: 网关额度慢时不整表挂死; 只发一次 (不重试), 到点先出列表, 慢的标未知
const SLOW = { HXAIOA_AGENTS_TIMEOUT_MS: "300" };
test("#1033 片5 ctx bridges: 额度接口慢到超时, 列表照出, 标未知, 只打一次额度接口", async () => {
  const { srv, dir } = await logged(() => new Promise((r) => setTimeout(() => r({ json: AGENTS }), 3000)));
  try {
    const t0 = Date.now();
    const r = await run(dir, srv.base, ["ctx", "bridges", "--json"], SLOW);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(Date.now() - t0 < 2500, `不等满 3 秒: ${Date.now() - t0}ms`);
    const j = JSON.parse(r.stdout);
    assert.equal(j.bridges.length, 3);
    assert.equal(j.bridges[0].busy, undefined);
    assert.match(j.agentErrors[0].error, /连不上服务端/);
    assert.equal(srv.reqs.filter((q) => q.path === `${CTX}/agents`).length, 1, "不重试");
  } finally {
    await srv.close();
  }
});

test("#1033 片5 ctx bridges: 服务端说额度还在取, 那一行写 额度未知, 网关提示进 stderr", async () => {
  const pending = { agents: [{ gateway: "gw1", agentId: "bot1", name: "白泽", busy: true, quotaError: "额度还在取 (网关 /quota 慢), 稍后再查" }], errors: [{ gateway: "gw1", error: "额度还在取 (网关 /quota 慢), 稍后再查" }] };
  const { srv, dir } = await logged(() => ({ json: pending }));
  try {
    const r = await run(dir, srv.base, ["ctx", "bridges"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^网关开发-白泽 .*\| 网关 忙 额度未知$/m);
    assert.match(r.stderr, /网关 gw1 忙闲额度未知: 额度还在取/);
  } finally {
    await srv.close();
  }
});

test("#1033 片5 ctx agents --quota: 额度接口慢到超时, 先出不带额度的列表, 额度标未知, 不重试挂死", async () => {
  const { srv, dir } = await logged((q) => (q?.query?.quota ? new Promise((r) => setTimeout(() => r({ json: AGENTS }), 3000)) : { json: { agents: AGENTS.agents.map(({ quotaLeft, quotaFull, ...a }) => a) } }));
  try {
    const t0 = Date.now();
    const r = await run(dir, srv.base, ["ctx", "agents", "--quota", "--flat"], SLOW);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(Date.now() - t0 < 2500, `${Date.now() - t0}ms`);
    assert.match(r.stdout, /白泽 \(gw1\/bot1\) .*额度未知 \(不自动派\): 未知 \(额度接口超时\)/);
    assert.match(r.stderr, /额度未知/);
    assert.equal(srv.reqs.filter((q) => q.path === `${CTX}/agents` && q.query.quota).length, 1);
  } finally {
    await srv.close();
  }
});

// #1853 d13: hxaioa ctx idle 看上一轮对账发给谁 / 为什么没发; --run [--force] 立即跑
test("ctx idle: 首行判出按类与去重, 每条一行发给谁 #seq 或没发出原因; --run --force 走 POST", async () => {
  const RUN = { at: Date.UTC(2026, 11, 27, 0, 0), items: 3, byKind: { idle: 2, close: 1 }, due: 2, deduped: 1, skippedNoTo: 1, rooms: [
    { room: "1", part: 1, to: ["NeKo-PM"], toIds: ["ctx:pm"], keys: ["idle:7:x"], sent: true, seq: 4600 },
    { room: "2", to: ["PM2"], toIds: ["ctx:pm2"], keys: ["close:9"], sent: false, error: "消息过长 (9100 字)" },
  ] };
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/idle` ? { json: { run: r.method === "POST" ? { ...RUN, force: true } : RUN } } : undefined));
  const dir = home();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
    const r = await run(dir, srv.base, ["ctx", "idle"]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), [
      "2026-12-27 00:00 UTC | 判出 3 (无人干活 2, 可结单 1) | 去重 1 | 要送 2 | 没调度方可 @ 丢掉 1",
      "- 群 1 第 1 条 | 已发给 NeKo-PM #4600 | idle:7:x",
      "- 群 2 | 没发出 (要 @ PM2): 消息过长 (9100 字) | close:9",
    ]);
    const f = await run(dir, srv.base, ["ctx", "idle", "--run", "--force"]);
    assert.match(f.stdout, /^2026-12-27 00:00 UTC \(force\) \| .*去重 1 \(已忽略\)/);
    assert.deepEqual(srv.reqs.filter((x) => x.path === `${CTX}/idle`).map((x) => [x.method, x.body]), [["GET", undefined], ["POST", { force: true }]]);
  } finally {
    await srv.close();
  }
});
