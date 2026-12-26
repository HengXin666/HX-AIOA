import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxScope } from "@hx-aioa/protocol";
import { AGENT_OPS } from "../../protocol/src/v1/ops-agent";
import { runOp, viaOp } from "../src/aop/op";
import type { ChainAspect } from "../src/aop/run";
import type { Core, ReqCtx } from "../src/core";
import { CTX_ROUTE_OPS, handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// Agent 能力 op 的 run 段 (#1042 #1168): 外接令牌与群密钥的路由都经 runOp, 切点 op.<id>.run; 插件只切到自己挂的那个 op
const G1 = "1001";
const deny = (op: string): ChainAspect => ({ plugin: "x.audit", mode: "around", run: async (x: { op: string }, next) => (x.op === op ? { res: new Response("审批中", { status: 423 }) } : next()) });
const fake = (a: Record<string, ChainAspect[]>) => ({ l2a: { aspects: (p: string) => a[p] ?? [] }, users: { get: () => null, ownerId: () => OWNER_UID } }) as unknown as Core;
const call = { method: "POST", path: "/api/v1/ctx/send", req: new Request(`${BASE}/api/v1/ctx/send`) };

test("runOp: 空链与没有插件宿主时就是原处理函数; 切面挂在 op.msg.send.run 只拦发消息, 别的 op 照常", async () => {
  const impl = () => new Response("ok");
  assert.equal(await (await runOp({} as Core, "msg.send", call, impl)).text(), "ok");
  assert.equal(await (await runOp(fake({}), "msg.send", call, impl)).text(), "ok");
  const core = fake({ "op.msg.send.run": [deny("msg.send")] });
  assert.equal((await runOp(core, "msg.send", call, impl)).status, 423);
  assert.equal((await runOp(core, "read.rooms", { ...call, method: "GET", path: "/api/v1/ctx/rooms" }, impl)).status, 200);
  await assert.rejects(runOp(fake({}), "msg.send", call, () => Promise.reject(new Error("坏了"))), /坏了/, "处理函数抛的错照旧交给路由层");
});

test("viaOp: 群密钥路由经 op.<id>.run, 切面拿到 op, 方法, 路径与群密钥 id", async () => {
  const seen: unknown[] = [];
  const spy: ChainAspect = { plugin: "x.audit", run: async (x: { op: string; method: string; path: string; key?: string }, next) => (seen.push([x.op, x.method, x.path, x.key]), next()) };
  const h = viaOp("patrol.next", () => new Response("next"));
  const url = new URL(`${BASE}/api/v1/chat-agent/next`);
  const c = { core: fake({ "op.patrol.next.run": [spy] }), req: new Request(url), url, params: [], who: { owner: false, key: { id: "k1", scopes: [], channels: [] } } } as unknown as ReqCtx;
  assert.equal(await (await h(c)).text(), "next");
  assert.deepEqual(seen, [["patrol.next", "GET", "/api/v1/chat-agent/next", "k1"]]);
});

test("外接令牌路由表: 每条都登记了 Agent 能力, ops-agent 里 /ctx/ 下有 http 的 op 都有路由且 op 对得上", () => {
  const ids = new Set(AGENT_OPS.map((o) => o.id));
  for (const r of CTX_ROUTE_OPS) assert.ok(ids.has(r.op), `${r.method} ${r.path} 的 op ${r.op} 不在 ops-agent.ts`);
  const norm = (p: string) => p.replace(/\{[^}]+\}/g, "{}");
  for (const o of AGENT_OPS) {
    const m = /^(\w+) (\/api\/v1\/ctx\/[^?\s]+)/.exec(o.surfaces.http ?? "");
    if (!m) continue;
    const route = CTX_ROUTE_OPS.find((r) => r.method === m[1] && norm(r.path) === norm(m[2]!));
    assert.ok(route, `${o.id} 的 ${o.surfaces.http} 没有路由`);
    // 同一路由的 op 按方法 + 路径认, 不看查询串: ctx pool 是 GET /ctx/agents?pick=1 (#1251, 8b74c05c9), 与 ctx agents 共用 gateway.agents 路由
    const same = AGENT_OPS.filter((x) => (x.surfaces.http ?? "").split("?")[0] === o.surfaces.http!.split("?")[0]).map((x) => x.id);
    assert.ok(same.includes(route.op), `${route.method} ${route.path} 记成 ${route.op}, 应是 ${same.join(" / ")} 之一`);
  }
});

test("handleCtx 经 runOp: 空链照常发; 审批插件挂 op.msg.send.run 拦下发消息, 读群不受影响", async () => {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  const g = await ctx.store.issue(OWNER_UID, { kind: "local", name: "Codex", scope: { kind: "room", channel: G1 } as CtxScope, perms: ["read", "send"], ttlMs: 86_400_000 });
  const req = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`${BASE}${path}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${g.token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    return res.status;
  };
  assert.equal(await req("POST", "/api/v1/ctx/send", { room: G1, text: "收到" }), 200);
  const seen: string[] = [];
  const audit: ChainAspect = { plugin: "x.audit", mode: "around", run: async (x: { op: string; uid?: string }, next) => (seen.push(`${x.op}:${x.uid}`), x.op === "msg.send" ? { res: new Response("{}", { status: 423 }) } : next()) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p.startsWith("op.") ? [audit] : []) } });
  assert.equal(await req("POST", "/api/v1/ctx/send", { room: G1, text: "再发" }), 423);
  assert.equal(await req("GET", "/api/v1/ctx/rooms"), 200);
  assert.deepEqual(seen, [`msg.send:${OWNER_UID}`, `read.rooms:${OWNER_UID}`]);
});
