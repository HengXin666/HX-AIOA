// #1251 人员池: ctx pool 一处看清在干活 / 可复用 / 未接入可派 / 额度用完或卡住, 末行下一个派活选谁
import assert from "node:assert/strict";
import { test } from "node:test";
import { poolLine, poolLines } from "../src/ctx-pool.mjs";

const A = (agentId, x = {}) => ({ gateway: "gw", gatewayName: "VPS", agentId, name: `原名-${agentId}`, busy: false, ...x });
const B = (state, topic, name = "服务端-甲") => ({ id: `ctx_${state}`, name, room: "100008", ...(topic ? { topic } : {}), state, lastActive: 1 });

test("分段与总数: 在干活写议题与动态, 可复用的排在未接入前, 末行是 auto 会选的人", () => {
  const run = A("run", { attached: true, busy: true, busySource: "bridge", quotaLeft: 60, bridge: { ...B("working", 16307, "服务端-衡鉴"), reason: "跑单测" } });
  const reuse = A("reuse", { attached: true, quotaLeft: 40, bridge: B("idle", 1194, "服务端-衡曜") });
  const fresh = A("fresh", { quotaLeft: 90 });
  const out = A("out", { quotaOut: true });
  const text = poolLines({ agents: [run, reuse, fresh, out], pick: [reuse, fresh], stats: { total: 4, quotaOut: 1 } });
  const lines = text.split("\n");
  assert.equal(lines[0], "共 4 个: 在干活 1, 可复用 1, 未接入有额度 1, 额度用完 1");
  assert.match(text, /在干活 1:\n {2}服务端-衡鉴 \(gw\/run\) \| 议题 #16307 \| 进行中: 跑单测 \| 额度剩 60%/);
  assert.match(text, /可复用 1:\n {2}服务端-衡曜 \(gw\/reuse\) \| 议题 #1194 \| 空闲 \| 额度剩 40%/);
  assert.match(text, /未接入可派 1:\n {2}原名-fresh \(gw\/fresh\) \| 未接入 \| 空闲 \| 额度剩 90%/);
  assert.match(text, /额度用完或卡住 1:/);
  assert.equal(lines.at(-1), "下一个派活会复用 服务端-衡曜 (hxaioa ctx dispatch auto)");
});

test("没有可复用时末行写接新的; 群里待命的写 群 x 待命", () => {
  assert.match(poolLines({ agents: [A("f", { quotaLeft: 5 })], pick: [A("f", { quotaLeft: 5 })] }), /没有可复用的, 下一个派活接新的 原名-f$/);
  assert.match(poolLine(A("r", { attached: true, bridge: B("idle") })), /\| 群 100008 待命 \| 空闲 \| 额度未知$/);
  assert.match(poolLines({ agents: [], pick: [] }), /没有可派的人$/);
});
