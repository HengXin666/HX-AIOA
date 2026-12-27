import assert from "node:assert/strict";
import { test } from "node:test";
import { CloudAgentService } from "../src/cloud-agent/service";
import { seedWorkspace, takeSeed } from "../src/cloud-agent/ws-seed";
import { memSql } from "./sql";

// #2040: 调度接入里刚读过的工作区当移组改名第一次提交的基线, 省掉一次整份 GET /workspace; 落后 (网关拒 rev) 照旧重读重放
const env = { TOKEN_SECRET: "s3cret" } as never;

function gw() {
  const ws = { rev: 5, groups: [{ id: "g1", name: "工作" }], bots: [{ id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1" }], accounts: { a1: { id: "a1", handle: "me@x.com" } } };
  const calls = { get: 0, post: 0, stale: 0 };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/api/v1", "")}`;
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return (calls.get++, Response.json({ ok: true, workspace: ws }));
    if (k === "POST /workspace/metadata") {
      calls.post++;
      const body = JSON.parse(String(init!.body));
      if (calls.stale > 0) return (calls.stale--, Response.json({ ok: false, error: { code: "stale_rev", message: "rev 落后" } }, { status: 409 }));
      ws.groups = body.groups;
      ws.rev++;
      return Response.json({ ok: true });
    }
    return Response.json({ ok: false }, { status: 404 });
  };
  return { ws, calls, fetch: fetch as typeof globalThis.fetch };
}

async function setup() {
  const g = gw();
  const svc = new CloudAgentService(env, memSql(), "t_gateway", g.fetch, "t_sent", "t_delivery", "u1");
  const row = await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  g.calls.get = 0; // 接入时验令牌读过一次, 不算
  return { g, svc, id: row.id };
}

test("#2040 种了快照: 改分组第一次提交不再整份读, 只用一次", async () => {
  const t = await setup();
  const ws = await t.svc.workspace(t.id);
  assert.equal(t.g.calls.get, 1);
  seedWorkspace(t.svc, t.id, ws);
  await t.svc.addGroup(t.id, "新组");
  assert.equal(t.g.calls.get, 1, "用种下的快照, 不再读");
  assert.equal(t.g.calls.post, 1);
  await t.svc.addGroup(t.id, "再一组");
  assert.equal(t.g.calls.get, 2, "快照只用一次, 下一次照旧读");
});

test("#2040 快照落后网关拒 rev: 照旧重读重放一次", async () => {
  const t = await setup();
  seedWorkspace(t.svc, t.id, await t.svc.workspace(t.id));
  t.g.calls.stale = 1;
  await t.svc.addGroup(t.id, "新组");
  assert.equal(t.g.calls.get, 2, "被拒后重读一次");
  assert.equal(t.g.calls.post, 2);
  assert.ok(t.g.ws.groups.some((x) => x.name === "新组"));
});

test("#2040 快照过期不用", () => {
  const svc = {};
  seedWorkspace(svc, "gw", { groups: [], agents: [] } as never, 1_000);
  assert.equal(takeSeed(svc, "gw", 1_000 + 16_000), undefined);
  seedWorkspace(svc, "gw", { groups: [], agents: [] } as never, 1_000);
  assert.ok(takeSeed(svc, "gw", 1_000 + 5_000));
  assert.equal(takeSeed(svc, "gw", 1_000 + 5_001), undefined, "取走后没了");
});
