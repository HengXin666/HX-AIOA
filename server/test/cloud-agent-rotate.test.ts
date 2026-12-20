import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_ROTATE_MAX, cloudAgentAutoRotated } from "@hx-aioa/protocol";
import { createProject } from "../src/cloud-agent/account-ops";
import { CloudAgentService } from "../src/cloud-agent/service";
import { ApiFail } from "../src/http";
import { memSql } from "./sql";

// #861: 按账号调网关被上游 403 (出口 IP 被拦) 时自动换 IP 重试同一请求, 最多 CLOUD_AGENT_ROTATE_MAX 次
const env = { TOKEN_SECRET: "s3cret" } as never;
const TOKEN = "tok";
const FORBIDDEN = "Hark API error 403: hark_forbidden";
const ROTATE = "POST /accounts/a1/proxy/rotate";

/** 假网关: blocked 次数内的发送回 403 (status 可换), 之后成功; rotateFail 时换 IP 也失败。 */
function fakeGateway(blocked: number, status = 403, rotateFail = false) {
  const calls: string[] = [];
  let left = blocked;
  const ws = { groups: [{ id: "g1", name: "工作" }], bots: [{ id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1" }], accounts: { a1: { id: "a1", handle: "me@x.com" } } };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/api/v1", "")}`;
    calls.push(k);
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === ROTATE) return rotateFail ? Response.json({ ok: false, error: { message: "没有可用节点" } }, { status: 409 }) : Response.json({ ok: true, proxy: { mode: "http" }, probed: 1, removed: 0 });
    if (k.startsWith("POST") && left > 0) {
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

async function setup(blocked: number, status = 403, rotateFail = false) {
  const g = fakeGateway(blocked, status, rotateFail);
  const s = new CloudAgentService(env, memSql(), "t_gateway", g.fetch, "t_sent", "t_delivery", "u1");
  const { id } = await s.add({ name: "VPS", base: "https://gw.example.com", token: TOKEN }, 1);
  g.calls.length = 0;
  return { ...g, s, id, rotates: () => g.calls.filter((c) => c === ROTATE).length };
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
