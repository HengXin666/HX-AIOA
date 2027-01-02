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

test("statusBody 带群 (#2544): --room 优先, 不写取 ctx listen 给的 AIOA_CTX_ROOM, 都没有不带; 只给群不算一项", () => {
  assert.equal(statusBody({ phase: "x", room: "g1" }, 1, { AIOA_CTX_ROOM: "g2" }).room, "g1");
  assert.equal(statusBody({ phase: "x" }, 1, { AIOA_CTX_ROOM: "g2" }).room, "g2");
  assert.equal("room" in statusBody({ phase: "x" }, 1, {}), false);
  assert.throws(() => statusBody({ room: "g1" }, 1, {}), /至少给一项/);
});

test("命令行 (#2544): ctx status / ctx ctl 的选项都登记了, strict 解析不报 Unknown option (没登录时报没登录)", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const main = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
  const env = { ...process.env, HXAIOA_HOME: mkdtempSync(join(tmpdir(), "hx-local-")), HXAIOA_NO_SELF_UPDATE: "1" };
  for (const args of [
    ["ctx", "status", "--room", "g1", "--phase", "写", "--task", "#1", "--progress", "1/2", "--blocked", "need_human", "--detail", "x", "--until", "10:00", "--product", "claude", "--models", "a,b", "--run-tests", "--write-repo", "--quota-left", "3", "--quota-reset", "11:00"],
    ["ctx", "status", "--idle", "--unblock"],
    ["ctx", "ctl", "a", "cancel", "--thread", "t1"],
    ["ctx", "ctl", "a", "resume", "s1", "--checkpoint", "3"],
  ]) {
    const r = spawnSync(process.execPath, [main, ...args], { env, encoding: "utf8", timeout: 20_000 });
    assert.doesNotMatch(`${r.stderr}${r.stdout}`, /Unknown option|unknown option/i, args.join(" "));
    assert.notEqual(r.status, 0, "没登录应失败");
  }
});
