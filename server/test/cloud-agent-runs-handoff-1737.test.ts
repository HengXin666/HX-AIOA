import assert from "node:assert/strict";
import { test } from "node:test";
import { hub, OWNER, row } from "./sdk-fixture";
import { fakeCloud, TOKEN } from "./cloud-agent-fake";

// #1737 v2 P3: 主人写直连后 "进行中" 由客户端按事件流推导 (协议 cloud-agent-runs.ts); 页面隐藏时把还在跑的交服务端登记 (POST .../runs), 回调照旧提醒
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

const P = await import("@hx-aioa/protocol");
const { cloudAgentPlugin } = await import("../src/cloud-agent/plugin");
const { ApiFail } = await import("../src/http");
const BASE = "https://cloud.example.com";
const T0 = 1_800_000_000_000;

function hosted() {
  const h = hub({ [P.CLOUD_AGENT_PLUGIN]: cloudAgentPlugin }, [row(P.CLOUD_AGENT_PLUGIN, { permissions: ["net:*"] })], { [OWNER]: [P.CLOUD_AGENT_PLUGIN] });
  const routes = h.host.routesOf(P.CLOUD_AGENT_PLUGIN);
  const call = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`https://aioa.test${path}`);
    for (const r of routes) {
      const m = r.method === method ? r.re.exec(url.pathname) : null;
      if (!m) continue;
      const req = new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return r.handler({ req, url, params: m.slice(1), who: { owner: true } as never, core: h.core as never });
    }
    throw new Error(`没有路由 ${method} ${path}`);
  };
  return { call };
}

const run = (messageId: string, at: number, accountId = "a1", projectId = "p1"): P.CloudRun => ({ messageId, accountId, projectId, text: "hi", at, status: "running" });

test("本机进行中: 发出记一条, 同账号会话的 Agent 消息或逐字最后一帧落定, 用户消息与别的会话不动; 停止记中断; 30 分钟超时", () => {
  let l = P.runsSent([], { messageId: "m1", accountId: "a1", projectId: "p1", text: "x".repeat(200), at: T0 });
  l = P.runsSent(l, { messageId: "m2", accountId: "a2", projectId: "p9", text: "b", at: T0 + 1 });
  assert.equal(l[0]!.messageId, "m2");
  assert.equal(l[1]!.text.length, 80);
  const user = P.runsOnEvent(l, { type: "message", agentId: "bot1", messageId: "u", accountId: "a1", projectId: "p1", role: "user" }, () => undefined, T0 + 5);
  assert.equal(user, l, "用户自己的消息不落定");
  const other = P.runsOnEvent(l, { type: "message", agentId: "bot1", messageId: "r", accountId: "a1", projectId: "p2", role: "assistant" }, () => undefined, T0 + 5);
  assert.deepEqual(other.map((r) => r.status), ["running", "running"], "别的会话不动");
  const byBot = P.runsOnEvent(l, { type: "delta", agentId: "bot1", messageId: "r", text: "", done: true }, (a) => (a === "bot1" ? "a1" : undefined), T0 + 6);
  assert.deepEqual(byBot.map((r) => [r.messageId, r.status, r.doneAt]), [["m2", "running", undefined], ["m1", "done", T0 + 6]], "没带账号时按 agentId 找");
  const stopped = P.runsSettle(l, "a2", "p9", "interrupted", T0 + 7);
  assert.equal(stopped[0]!.status, "interrupted");
  const late = P.runsExpire(l, T0 + P.CLOUD_AGENT_RUN_TIMEOUT_MS);
  assert.deepEqual(late.map((r) => r.status), ["running", "timeout"]);
  assert.equal(P.runsExpire(l, T0 + 10), l, "没超时不换新数组");
});

test("合并: 同 messageId 落定的优先; 服务端的桥接行并进来; 交登记只取在跑的", () => {
  const local = [{ ...run("m1", T0), status: "done" as const, doneAt: T0 + 9 }, run("m2", T0 + 1)];
  const server = [run("m1", T0), { ...run("m2", T0 + 1), status: "error" as const, error: "额度用完" }, run("b1", T0 + 2, "a3")];
  const m = P.runsMerge(local, server);
  assert.deepEqual(m.map((r) => [r.messageId, r.status]), [["b1", "running"], ["m2", "error"], ["m1", "done"]]);
  assert.deepEqual(P.runsToRegister(m).map((r) => r.messageId), ["b1"]);
});

test("入参: messageId 与 id 校验, 条数上限", () => {
  assert.deepEqual(P.parseCloudAgentRunsIn({ runs: [{ messageId: "m1", accountId: "a1", projectId: "p1", text: "hi", at: T0 }] }), { runs: [{ messageId: "m1", accountId: "a1", projectId: "p1", text: "hi", at: T0 }] });
  assert.equal(typeof P.parseCloudAgentRunsIn({ runs: [] }), "string");
  assert.equal(typeof P.parseCloudAgentRunsIn({ runs: [{ messageId: "../x", text: "" }] }), "string");
  assert.equal(typeof P.parseCloudAgentRunsIn({ runs: [{ messageId: "m1", accountId: "a/b", text: "" }] }), "string");
  assert.equal(typeof P.parseCloudAgentRunsIn({ runs: Array.from({ length: P.CLOUD_AGENT_RUNS_REGISTER_MAX + 1 }, (_, i) => ({ messageId: `m${i}`, text: "" })) }), "string");
});

test("附件代理地址拆回 gateway / accountId / ref, 不是代理地址 null", () => {
  const url = P.cloudMediaProxyUrl("gw1", "a1", "harkatt://x/y.png?k=1&z=2");
  assert.deepEqual(P.parseCloudMediaProxyUrl(url), { gateway: "gw1", accountId: "a1", ref: "harkatt://x/y.png?k=1&z=2" });
  assert.equal(P.parseCloudMediaProxyUrl("/api/v1/files/x"), null);
  assert.equal(P.parseCloudMediaProxyUrl("https://cdn.example.com/a.png"), null);
});

test("交登记: 还在跑的直连发送进服务端 runs, 同一条再交不重复; 入参不对 400", async () => {
  const cloud = fakeCloud();
  const real = globalThis.fetch;
  globalThis.fetch = cloud.fetch;
  try {
    const on = hosted();
    const g = (await (await on.call("POST", "/api/v1/cloud-agent/gateways", { name: "VPS", base: BASE, token: TOKEN })).json()) as { id: string };
    const path = `/api/v1/cloud-agent/gateways/${g.id}/runs`;
    const now = Date.now();
    const body = { runs: [{ messageId: "m1", accountId: "a1", projectId: "p1", text: "跑个任务", at: now }] };
    assert.deepEqual(await (await on.call("POST", path, body)).json(), { ok: true, registered: 1 });
    assert.deepEqual(await (await on.call("POST", path, body)).json(), { ok: true, registered: 0 }, "已登记的跳过");
    const runs = ((await (await on.call("GET", path)).json()) as { runs: P.CloudRun[] }).runs;
    assert.deepEqual(runs.map((r) => [r.messageId, r.accountId, r.projectId, r.status, r.at]), [["m1", "a1", "p1", "running", now]]);
    await assert.rejects(on.call("POST", path, { runs: [] }), (e: unknown) => e instanceof ApiFail && e.status === 400);
  } finally {
    globalThis.fetch = real;
  }
});
