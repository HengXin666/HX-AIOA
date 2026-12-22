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
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/bridges` ? { json: BRIDGES } : r.path === `${CTX}/agents` ? agents() : undefined));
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

test("ctx bridges: 网关列表取不到照样列, 只是没有忙闲", async () => {
  const { srv, dir } = await logged(() => ({ status: 502, json: { error: "网关挂了" } }));
  try {
    const r = await run(dir, srv.base, ["ctx", "bridges"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^网关开发-白泽 \| 群 1 议题 #7 \| 进行中: 正在读代码 \| 派活 #4520 \| 最后活动 2 分钟前 \| 网关 gw1$/m);
  } finally {
    await srv.close();
  }
});
