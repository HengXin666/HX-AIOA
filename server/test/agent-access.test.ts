import assert from "node:assert/strict";
import { test } from "node:test";
import { agentAccess, type ChatAgent } from "@hx-aioa/protocol";

// 接入步骤与中间态 (#201): Web 与安卓同一套规则
const T0 = Date.UTC(2026, 10, 30, 12);
const MIN = 60_000;
const CH = "g";
const base: ChatAgent = { keyId: "k1", sourceId: "s1", name: "整理员", reads: [CH], created: T0, pending: true, setup: 1 };
const states = (a: ChatAgent, now: number, listening = false) => agentAccess(a, now, listening, CH).steps.map((s) => s.state).join(",");
const keys = (a: ChatAgent, now: number) => agentAccess(a, now, false, CH).issues.map((i) => i.key);

test("新接入还没报到: 第二步进行中, 提醒把接入语发给它", () => {
  assert.equal(states(base, T0 + MIN), "done,current,todo,todo");
  assert.deepEqual(keys(base, T0 + MIN), ["unused"]);
});

test("重新接入后旧密钥的活跃不算: 新密钥没用过就是出错, 状态不能显示正常", () => {
  const rotated: ChatAgent = { ...base, keyId: "k2", rotated: T0 + 10 * MIN, active: T0 + 9 * MIN, joined: T0 + 5 * MIN, pending: true, skills: { setup: 1, skills: {} } };
  const acc = agentAccess(rotated, T0 + 11 * MIN, false, CH);
  assert.equal(acc.level, "error");
  assert.equal(acc.issues[0]!.key, "revoked");
  assert.equal(acc.steps[1]!.state, "error");
  assert.equal(acc.used, false);
  // 在线监听说明新密钥已经能用
  assert.equal(agentAccess(rotated, T0 + 11 * MIN, true, CH).issues.some((i) => i.key === "revoked"), false);
});

test("用新密钥动过但没报到: 提醒重新 ack", () => {
  const a: ChatAgent = { ...base, rotated: T0 + 10 * MIN, active: T0 + 12 * MIN, joined: T0 + 5 * MIN };
  assert.ok(keys(a, T0 + 13 * MIN).includes("noReport"));
  assert.equal(states(a, T0 + 13 * MIN), "done,done,current,todo");
});

test("报到并按触发方式跑过一轮: 全部完成, 没有中间态", () => {
  const a: ChatAgent = { ...base, pending: false, joined: T0 + MIN, active: T0 + 2 * MIN, lastRun: T0 + 2 * MIN, skills: { setup: 1, skills: {} }, trigger: { expr: "*/30 * * * *", at: T0 + MIN } };
  const acc = agentAccess(a, T0 + 3 * MIN, false, CH);
  assert.equal(acc.steps.map((s) => s.state).join(","), "done,done,done,done");
  assert.equal(acc.level, "ok");
});

test("其它中间态: 读不到本群, 接入版本落后, 没上报触发方式, 很久没动静", () => {
  const a: ChatAgent = { ...base, reads: [], pending: false, joined: T0 + MIN, active: T0 + MIN, setup: 2, skills: { setup: 1, skills: {} } };
  const k = keys(a, T0 + 3 * 86_400_000);
  for (const x of ["noRead", "setup", "noTrigger", "idle"]) assert.ok(k.includes(x as never), x);
  assert.equal(k[0], "setup");
});

test("仅推送: 第一次推消息就算报到与运行, 不要求触发方式; 读不到本群也要提醒 (要看主人的反馈, #201)", () => {
  const a: ChatAgent = { ...base, mode: "push", active: T0 + MIN };
  assert.equal(states(a, T0 + 2 * MIN), "done,done,done,done");
  assert.deepEqual(keys(a, T0 + 2 * MIN), []);
  assert.deepEqual(keys({ ...a, reads: [] }, T0 + 2 * MIN), ["noRead"]);
});
