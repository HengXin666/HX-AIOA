import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_ROTATE_BUDGET_MS, CLOUD_AGENT_ROTATE_MAX, CLOUD_AGENT_ROTATE_WAIT_MS, cloudAgentAutoRotated, cloudAgentRotateWait } from "@hx-aioa/protocol";
import { createProject } from "../src/cloud-agent/account-ops";
import { CloudAgentService } from "../src/cloud-agent/service";
import { ApiFail } from "../src/http";
import { memSql } from "./sql";

// #861: 按账号调网关被上游 403 (出口 IP 被拦) 时自动换 IP 重试同一请求, 最多 CLOUD_AGENT_ROTATE_MAX 次
const env = { TOKEN_SECRET: "s3cret" } as never;
const TOKEN = "tok";
const FORBIDDEN = "Hark API error 403: hark_forbidden";
const ROTATE = "POST /accounts/a1/proxy/rotate";

/** 假时钟 (#1053): sleep 只把时间往前拨, 记下每次等了多久。 */
function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return { sleeps, now: () => t, sleep: async (ms: number) => void (sleeps.push(ms), (t += ms)) };
}

/** 假网关: blocked 次数内的发送回 403 (status 可换), 之后成功; rotateFail 时换 IP 也失败; script 给了就按它逐次回 (403 / net 连不上 / 500 / ok)。 */
function fakeGateway(blocked: number, status = 403, rotateFail = false, script?: ("403" | "net" | "500" | "ok" | "timeout")[]) {
  const calls: string[] = [];
  let left = blocked;
  const ws = { groups: [{ id: "g1", name: "工作" }], bots: [{ id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1" }], accounts: { a1: { id: "a1", handle: "me@x.com" } } };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/api/v1", "")}`;
    calls.push(k);
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === ROTATE) return rotateFail ? Response.json({ ok: false, error: { message: "没有可用节点" } }, { status: 409 }) : Response.json({ ok: true, proxy: { mode: "http" }, probed: 1, removed: 0 });
    const step = k.startsWith("POST") && script ? script.shift() : undefined;
    if (step === "net") throw new TypeError("fetch failed");
    if (step === "timeout") throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    if (step === "403" || step === "500") return Response.json({ ok: false, error: { message: step === "403" ? FORBIDDEN : "坏了" } }, { status: Number(step) });
    if (k.startsWith("POST") && !step && left > 0) {
      left--;
      return Response.json({ ok: false, error: { message: status === 403 ? FORBIDDEN : "坏了" } }, { status });
    }
    if (k === "POST /bots/bot1/messages") return Response.json({ ok: true, messageId: "m1", accountId: "a1", projectId: "p1" });
    if (k === "POST /accounts/a1/projects/p1/messages") return Response.json({ ok: true, messageId: "m2" });
    if (k === "POST /accounts/a1/projects") return Response.json({ ok: true, project: { id: "p7", title: "t" } });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
}

async function setup(blocked: number, status = 403, rotateFail = false, script?: ("403" | "net" | "500" | "ok" | "timeout")[]) {
  const g = fakeGateway(blocked, status, rotateFail, script);
  const s = new CloudAgentService(env, memSql(), "t_gateway", g.fetch, "t_sent", "t_delivery", "u1");
  const clock = fakeClock();
  s.clock = clock;
  const switched: { rotations: number; retryAt: number }[] = [];
  s.switching = (x) => switched.push({ rotations: x.rotations, retryAt: x.retryAt });
  const { id } = await s.add({ name: "VPS", base: "https://gw.example.com", token: TOKEN }, 1);
  g.calls.length = 0;
  return { ...g, s, id, clock, switched, rotates: () => g.calls.filter((c) => c === ROTATE).length };
}

test("第一次 403, 换一次 IP 后成功: 发到会话, 发给 Agent, 新开对话都只换一次", async () => {
  for (const run of [(s: CloudAgentService, id: string) => s.sendToProject(id, "a1", "p1", "hi"), (s: CloudAgentService, id: string) => s.send(id, "bot1", "hi"), (s: CloudAgentService, id: string) => createProject(s, id, "a1", "t")]) {
    const t = await setup(1);
    const r = (await run(t.s, t.id)) as { messageId?: string; id?: string };
    assert.ok(r.messageId || r.id, "调用成功");
    assert.equal(t.rotates(), 1, "只换一次");
  }
});

test("一直 403: 换满上限后抛错, 带原话与已自动换 IP 次数", async () => {
  const t = await setup(99);
  await assert.rejects(t.s.sendToProject(t.id, "a1", "p1", "hi"), (e: unknown) => {
    assert.ok(e instanceof ApiFail && e.status === 403);
    assert.ok(e.message.includes(FORBIDDEN), "原话还在");
    assert.ok(e.message.includes(`已自动换 IP ${CLOUD_AGENT_ROTATE_MAX} 次`));
    assert.ok(cloudAgentAutoRotated(e.message));
    return true;
  });
  assert.equal(t.rotates(), CLOUD_AGENT_ROTATE_MAX);
});

test("非 403 不重试; 换 IP 自己失败就停并带上原因", async () => {
  const t = await setup(1, 500);
  await assert.rejects(t.s.sendToProject(t.id, "a1", "p1", "hi"), (e: unknown) => e instanceof ApiFail && e.status === 502);
  assert.equal(t.rotates(), 0);
  const f = await setup(99, 403, true);
  await assert.rejects(f.s.sendToProject(f.id, "a1", "p1", "hi"), (e: unknown) => e instanceof ApiFail && e.status === 403 && e.message.includes("(自动换 IP 失败: 没有可用节点)"));
  assert.equal(f.rotates(), 1);
});

test("切点 cloud-agent.forbidden.retry: 切面可以不换直接停 (短路), 原话原样抛", async () => {
  const t = await setup(1);
  const seen: number[] = [];
  t.s.retry = async (x) => (seen.push(x.attempt), { retry: false });
  await assert.rejects(t.s.sendToProject(t.id, "a1", "p1", "hi"), (e: unknown) => e instanceof ApiFail && e.message === FORBIDDEN);
  assert.deepEqual(seen, [1]);
  assert.equal(t.rotates(), 0);
});

// #1053: 换完 IP 先等新出口稳定再重发; 宽限期内连不上 / 5xx 同一 IP 退避重试, 不再换也不计次
const SEND = "POST /accounts/a1/projects/p1/messages";

test("403 -> 换 IP -> 两次连不上 -> 成功: 只换 1 次, 换完先等 3 秒才重发, 之后退避", async () => {
  const t = await setup(0, 403, false, ["403", "net", "net", "ok"]);
  const r = await t.s.sendToProject(t.id, "a1", "p1", "hi");
  assert.equal(r.messageId, "m2");
  assert.equal(t.rotates(), 1);
  assert.deepEqual(t.calls.filter((c) => c === SEND || c === ROTATE), [SEND, ROTATE, SEND, SEND, SEND]);
  assert.equal(t.clock.sleeps[0], CLOUD_AGENT_ROTATE_WAIT_MS, "换完不立刻重发");
  assert.equal(t.clock.sleeps.length, 3, "换后等一次, 两次没通各退避一次");
  assert.ok(t.clock.sleeps[2]! > t.clock.sleeps[1]!, "退避翻倍");
  assert.deepEqual(t.switched, [{ rotations: 1, retryAt: 1_000_000 + CLOUD_AGENT_ROTATE_WAIT_MS }]);
});

test("一直 403: 换满上限后判失败 (带 rotated), 每次换后的等待翻倍, 不超预算", async () => {
  const t = await setup(99);
  await assert.rejects(t.s.sendToProject(t.id, "a1", "p1", "hi"), (e: unknown) => {
    assert.ok(e instanceof ApiFail && e.status === 403);
    assert.equal((e as { rotated?: number }).rotated, CLOUD_AGENT_ROTATE_MAX);
    return true;
  });
  assert.equal(t.rotates(), CLOUD_AGENT_ROTATE_MAX);
  assert.deepEqual(t.clock.sleeps, [1, 2, 3].map(cloudAgentRotateWait));
  assert.deepEqual(t.switched.map((x) => x.rotations), [1, 2, 3]);
  assert.ok(t.clock.now() - 1_000_000 <= CLOUD_AGENT_ROTATE_BUDGET_MS);
});

test("换后新 IP 一直不通: 宽限期过了判 IP 失败, 不再换, 不无限重试", async () => {
  const t = await setup(0, 403, false, ["403", ...Array<"net">(50).fill("net")]);
  await assert.rejects(t.s.sendToProject(t.id, "a1", "p1", "hi"), (e: unknown) => e instanceof ApiFail && e.status === 403 && (e as { rotated?: number }).rotated === 1);
  assert.equal(t.rotates(), 1);
  assert.ok(t.calls.filter((c) => c === SEND).length < 10);
});

test("没换过 IP 时的 5xx 照旧不重试", async () => {
  const t = await setup(0, 403, false, ["500", "ok"]);
  await assert.rejects(t.s.sendToProject(t.id, "a1", "p1", "hi"), (e: unknown) => e instanceof ApiFail && e.status === 502);
  assert.equal(t.calls.filter((c) => c === SEND).length, 1);
  assert.deepEqual(t.clock.sleeps, []);
});

test("换 IP 后超时不重发: 网关可能已收下, 没有去重键, 重发会让 Agent 收两遍", async () => {
  const t = await setup(0, 403, false, ["403", "timeout", "ok"]);
  await assert.rejects(t.s.sendToProject(t.id, "a1", "p1", "hi"), (e: unknown) => e instanceof ApiFail && e.status === 502);
  assert.equal(t.calls.filter((c) => c === SEND).length, 2, "只在换 IP 后重发一次");
  assert.equal(t.rotates(), 1);
});
