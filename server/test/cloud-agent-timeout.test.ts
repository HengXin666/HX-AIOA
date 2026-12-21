import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER } from "./sdk-fixture";
import { memSql } from "./sql";

// 新桥接偶发 502 (排查片): 调云端超时要说清哪个接口等了几秒, 与连不上分开; 新开对话 (建会话 + 第一条) 按 CLOUD_AGENT_NEW_TALK_TIMEOUT_MS 等
const P = await import("@hx-aioa/protocol");
const { CloudAgentService } = await import("../src/cloud-agent/service");
const { createProject } = await import("../src/cloud-agent/account-ops");
const { ApiFail } = await import("../src/http");

const env = { TOKEN_SECRET: "s3cret" } as never;
const BASE = "https://cloud.example.com/ba";

async function setup(slow: (path: string) => boolean) {
  const fetch = (async (input: RequestInfo | URL) => {
    const k = new URL(String(input)).pathname.replace("/ba/api/v1", "");
    if (k === "/health") return Response.json({ ok: true });
    if (k === "/workspace") return Response.json({ ok: true, workspace: { groups: [], bots: [], accounts: {} } });
    if (slow(k)) throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    if (k.endsWith("/projects")) return Response.json({ ok: true, project: { id: "p9" } });
    throw new TypeError("fetch failed");
  }) as typeof globalThis.fetch;
  const s = new CloudAgentService(env, memSql(), "p_ca_gw", fetch, "p_ca_sent", "p_ca_dl", OWNER);
  const g = await s.add({ name: "VPS", base: BASE, token: "t_1" }, 1);
  return { s, id: g.id };
}

test("超时报错写明接口与秒数, 说网关可能已收下; 连不上照旧", async () => {
  const t = await setup((k) => k.endsWith("/projects"));
  await assert.rejects(createProject(t.s, t.id, "a1", "接入 小明"), (e: unknown) => e instanceof ApiFail && e.status === 502 && e.message === P.cloudTimeoutText("POST", "/accounts/a1/projects", P.CLOUD_AGENT_TIMEOUT_MS));
  await assert.rejects(t.s.call(t.id, "GET", "/bots/x/messages?limit=5"), (e: unknown) => e instanceof ApiFail && /^连不上云端/.test(e.message));
  assert.equal(P.cloudTimeoutText("GET", "/bots/x/messages?limit=5", 20_000), "云端 GET /bots/x/messages 20 秒没回 (超时), 网关可能已经收下");
});

test("建对话可放宽等待: createProject 把 ms 交给 call", async () => {
  const t = await setup(() => false);
  const seen: (number | undefined)[] = [];
  const call = t.s.call.bind(t.s);
  t.s.call = (id: string, method: string, path: string, body?: unknown, ms?: number) => (seen.push(ms), call(id, method, path, body, ms));
  assert.equal((await createProject(t.s, t.id, "a1", "接入 小明", P.CLOUD_AGENT_NEW_TALK_TIMEOUT_MS)).id, "p9");
  assert.deepEqual(seen, [P.CLOUD_AGENT_NEW_TALK_TIMEOUT_MS]);
  assert.ok(P.CLOUD_AGENT_NEW_TALK_TIMEOUT_MS > P.CLOUD_AGENT_TIMEOUT_MS);
});
