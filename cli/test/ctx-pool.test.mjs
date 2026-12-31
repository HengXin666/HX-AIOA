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
  assert.equal(lines[0], "共 4 个: 在干活 1, 待报到 0, 可复用 1, 未接入有额度 1, 额度用完 1, 可派里额度充足 0");
  assert.match(text, /在干活 1:\n {2}服务端-衡鉴 \(gw\/run\) \| 议题 #16307 \| 进行中: 跑单测 \| 已用 40%/);
  assert.match(text, /可复用 1:\n {2}服务端-衡曜 \(gw\/reuse\) \| 议题 #1194 \| 空闲 \| 已用 60%/);
  assert.match(text, /未接入可派 1:\n {2}原名-fresh \(gw\/fresh\) \| 未接入 \| 空闲 \| 已用 10%/);
  assert.match(text, /额度用完或卡住 1:/);
  assert.equal(lines.at(-1), "下一个派活会复用 服务端-衡曜 (hxaioa ctx dispatch auto)");
});

test("没有可复用时末行写接新的; 群里待命的写 群 x 待命", () => {
  assert.match(poolLines({ agents: [A("f", { quotaLeft: 5 })], pick: [A("f", { quotaLeft: 5 })] }), /没有可复用的, 下一个派活接新的 原名-f$/);
  assert.match(poolLine(A("r", { attached: true, bridge: B("idle") })), /\| 群 100008 待命 \| 空闲 \| 额度未知$/);
  assert.match(poolLines({ agents: [], pick: [] }), /没有可派的人$/);
});

// #1589: 可复用的是 75k 小额度, 未接入的 8M 排在它前面; 末行写接新的并标出; 首行数可派里额度充足的
test("额度总量: 小额度的可复用排在充足的新人后面, 末行与行尾标小额度", () => {
  const M = (daily, used = 0) => [{ label: "今日额度", used, limit: daily, unit: "token" }, { label: "周期额度", used, limit: daily * 5, unit: "token" }];
  const small = A("small", { attached: true, quotaLeft: 100, quotaFull: true, quotaMeters: M(75_000), bridge: B("idle", 1194, "服务端-小") });
  const big = A("big", { quotaLeft: 99, quotaMeters: M(8_000_000, 80_000) });
  const text = poolLines({ agents: [small, big], pick: [big, small] });
  assert.match(text.split("\n")[0], /可派里额度充足 1$/);
  assert.match(text, /服务端-小 \(gw\/small\) \| 议题 #1194 \| 空闲 \| 额度满 \(今日额度 0\/75k, 周期额度 0\/375k\) \[小额度 剩 75k\]/);
  assert.equal(text.split("\n").at(-1), "可复用的额度小, 排在后面, 下一个派活接新的 原名-big");
  assert.equal(poolLines({ agents: [small], pick: [small] }).split("\n").at(-1), "下一个派活会复用 服务端-小 [小额度 剩 75k] (hxaioa ctx dispatch auto)");
});

test("派活没接成 (#1294): 次行四类次数, 拒接过的单列一段写原话, 不混进额度用完或卡住", () => {
  const bad = A("bad", { refused: { kind: "no_workspace", at: 1, said: "我不走工作区授权" } });
  const text = poolLines({ agents: [bad, A("f", { quotaLeft: 5 })], pick: [A("f", { quotaLeft: 5 })], fails: { policy_refused: 2, no_workspace: 1, no_quota: 0, no_auth: 0, timeout: 3 } });
  assert.equal(text.split("\n")[1], "近 3 天派活没接成: 策略拒接 2, 工作区没开 1, 没额度 0, 没登录 0, 超时没回应 3");
  assert.match(text, /拒接冷却中 \(正在重接, 30 分钟后可派\) 1:\n {2}原名-bad \(gw\/bad\) \| 工作区没开 \| 拒接 · 正在重接, 30 分钟内不另派: "我不走工作区授权" \| 额度未知/);
  assert.doesNotMatch(text, /额度用完或卡住/);
});

// #1795: 待报到 (接入说明送到了还没报到) 忙但没开工, 单列一段, 不算在干活
test("待报到不算在干活: 首行分开数, 单列待报到一段", () => {
  const wait = A("wait", { attached: true, busy: true, busySource: "bridge", bridge: B("pending", 24482, "服务端-等") });
  const run = A("run", { attached: true, busy: true, quotaLeft: 60, bridge: B("working", 16307, "服务端-跑") });
  const text = poolLines({ agents: [wait, run], pick: [] });
  assert.match(text.split("\n")[0], /在干活 1, 待报到 1,/);
  assert.match(text, /在干活 1:\n {2}服务端-跑 /);
  assert.match(text, /待报到 \(没开工\) 1:\n {2}服务端-等 \(gw\/wait\) \| 议题 #24482 \| 待报到 \| 额度未知/);
});

// #1736: 首行的在干活 / 可复用 / 待报到取服务端 stats, 分段同一判据; 没经桥接却忙的不算在干活, 单列别处忙
test("口径统一: 首行数取服务端 stats, 别处忙的不进在干活, 已接入但没桥接的不算可复用", () => {
  const other = A("other", { busy: true, quotaLeft: 50 });
  const att = A("att", { attached: true, quotaLeft: 90 });
  const text = poolLines({ agents: [other, att], pick: [att], stats: { total: 2, working: 0, pending: 0, reusable: 0, quotaOut: 0 } });
  assert.match(text.split("\n")[0], /在干活 0, 待报到 0, 可复用 0,/);
  assert.match(text, /在干活 0:\n可复用 0:/);
  assert.match(text, /别处忙 \(不经本群派活\) 1:\n {2}原名-other/);
});

// #2254: 网关快照报忙但回合已落定的单列, 首行带数, 不算在干活也不进卡住
test("网关报忙但回合已落定: 首行带数, 单列一段写快照动态, 不进额度用完或卡住", () => {
  const gw = A("gw", { attached: true, busy: true, busySource: "gateway", activity: "Checking your accounts", quotaLeft: 60, bridge: B("idle", 29479, "服务端-残") });
  const err = A("err", { attached: true, busy: true, busySource: "gateway", quotaLeft: 60, bridge: { ...B("error", 25784, "前端-错"), reason: "网关没送到" } });
  const text = poolLines({ agents: [gw, err], pick: [], stats: { total: 2, working: 0, pending: 0, reusable: 0, quotaOut: 0, busySettled: 2 } });
  assert.match(text.split("\n")[0], /在干活 0, 待报到 0, 网关报忙但回合已落定 2,/);
  assert.match(text, /网关报忙但回合已落定 \(不算在干活, 不可派\) 2:\n {2}服务端-残 \(gw\/gw\) \| 议题 #29479 \| 空闲 \(网关报忙, 回合已落定, 快照动态 Checking your accounts\)/);
  assert.doesNotMatch(text, /额度用完或卡住/);
});
