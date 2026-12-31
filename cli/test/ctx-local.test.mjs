// #2419 本地 Agent 适配器: ctx status 参数拼上报体, ctx ctl 参数, listen 交出的 ctl 指令转 ACP 或写成触发包
import assert from "node:assert/strict";
import { test } from "node:test";
import { ORCH_ENV_TOKEN, ORCH_ENV_URL, ctlApply, ctlBody, ctlText, statusBody, whenOf } from "../src/ctx-local.mjs";

test("statusBody: 阶段, 进度, 阻塞, 能力, 额度, 回执各自拼对; 什么都没给报用法", () => {
  const b = statusBody({ phase: "写测试", task: "#12", progress: "3/5", blocked: "quota", detail: "日额用完", until: "1767088800000", product: "claude", models: "opus,sonnet", "run-tests": true, "quota-left": "unknown", ack: "a,b" }, 7);
  assert.deepEqual(b, {
    working: { phase: "写测试", task: "#12", progress: { done: 3, total: 5 }, ts: 7 },
    blocked: { reason: "quota", detail: "日额用完", until: 1767088800000 },
    caps: { models: ["opus", "sonnet"], runTests: true, writeRepo: false, product: "claude" },
    quota: { left: null },
    ack: ["a", "b"],
  });
  assert.deepEqual(statusBody({ idle: true, unblock: true }), { working: null, blocked: null });
  assert.throws(() => statusBody({}), /至少给一项/);
  assert.throws(() => statusBody({ blocked: "sleepy" }), /--blocked 只能是/);
  assert.throws(() => statusBody({ phase: "x", progress: "3" }), /done\/total/);
  assert.equal(new Date(whenOf("18:30", new Date(2026, 11, 30, 9))).getHours(), 18);
});

test("ctlBody: cancel 带线程, resume 要会话, 别的报错", () => {
  assert.deepEqual(ctlBody({ thread: "t1" }, ["本地", "cancel"]), { to: "本地", ctl: { op: "cancel", thread: "t1" } });
  assert.deepEqual(ctlBody({ checkpoint: 12 }, ["g1", "resume", "s9"]), { to: "g1", ctl: { op: "resume", session: "s9", checkpoint: "12" } });
  assert.throws(() => ctlBody({}, ["g1", "resume"]), /会话 id/);
  assert.throws(() => ctlBody({}, ["g1", "stop"]), /cancel \/ resume/);
});

const F = { t: "ctl", id: "c1", ctl: { op: "resume", session: "s9", checkpoint: "12" }, at: 1, by: "g0" };

test("ctlApply: ACP 会话 (有编排端点) 交给探针的 ctl 操作, 带会话令牌头", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => (seen.push({ url, init }), { status: 200, json: async () => ({ ok: true, r: { reverted: 12, resumed: "s9" } }) });
  const r = await ctlApply(F, { [ORCH_ENV_URL]: "http://127.0.0.1:1/orch", [ORCH_ENV_TOKEN]: "tok" }, fetchImpl);
  assert.equal(r.via, "acp");
  assert.equal(seen[0].init.headers["x-hx-orch"], "tok");
  assert.deepEqual(JSON.parse(seen[0].init.body), { op: "ctl", ctl: F.ctl });
});

test("ctlApply: 不是 ACP 会话, 或探针不认, 都写成触发包交给 Agent 自己处理", async () => {
  const plain = await ctlApply(F, {});
  assert.equal(plain.via, "packet");
  assert.equal(plain.text, ctlText(F));
  assert.match(plain.text, /^ctl=c1 op=resume\n/);
  assert.match(plain.text, /hxaioa ctx status --ack c1/);
  const refused = await ctlApply(F, { [ORCH_ENV_URL]: "http://x", [ORCH_ENV_TOKEN]: "t" }, async () => ({ status: 200, json: async () => ({ ok: false, err: "未知操作" }) }));
  assert.equal(refused.via, "packet");
});
