import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_PLUGIN, PATH_CTX_DISPATCH_BRIDGE, type CtxDispatchBridged } from "@hx-aioa/protocol";
import { gwReplay } from "../src/cloud-agent/gw-prefetch";
import { CloudAgentService } from "../src/cloud-agent/service";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { bridgeViaWorker, HEADER_GW_JOB } from "../src/ctx/bridge-worker";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE as HUB, chatCore } from "./chat-core";
import { aspectHost } from "./hxoa-aspects";
import { proj } from "./hxoa-logical-setup";

// #1681: 调度接入新开对话的投递 (建对话, 发接入语, 请网关盯动态) 在 Worker 里等网关, Hub (DO) 每一拍只做短读写; 送达, 送不到收回改回, 照原路
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_in";
const ROOM = "1001";
const SLOW_MS = 150;
const WS = "w:team";

function fakeGateway(fail402 = false) {
  const ws = {
    groups: [{ id: "g1", name: "工作" }],
    bots: [{ id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1" } as Record<string, unknown>],
    accounts: { a1: { id: "a1", handle: "me@x.com", platform: "hark" } },
  };
  const calls: string[] = [];
  const sent: string[] = [];
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const k = `${init?.method ?? "GET"} ${path}`;
    calls.push(k);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "GET /accounts/a1/quota") return Response.json({ ok: true, accountId: "a1", quota: { dailyUsed: 1, dailyLimit: 100 } });
    if (k === "POST /workspace/metadata") {
      ws.groups = body.groups;
      for (const b of body.bots as Array<{ name: string; groupId: string }>) Object.assign(ws.bots[0]!, { name: b.name, groupId: b.groupId });
      return Response.json({ ok: true });
    }
    if (k === "POST /accounts/a1/projects") return new Promise((r) => setTimeout(() => r(Response.json({ ok: true, project: { id: "p9", title: body.title } })), SLOW_MS));
    if (k === "POST /accounts/a1/projects/p9/messages") {
      if (fail402) return Response.json({ ok: false, error: { message: "额度用完" } }, { status: 402 });
      sent.push(body.text);
      return new Promise((r) => setTimeout(() => r(Response.json({ ok: true, messageId: "m5" })), SLOW_MS));
    }
    if (k === "POST /accounts/a1/watch") return Response.json({ ok: true, watching: true });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { ws, calls, sent, net: net as typeof fetch };
}

async function world(fail402 = false) {
  const t = chatCore([ISSUER]);
  const gw = fakeGateway(fail402);
  const hubCalls: string[] = [];
  // Hub 里插件出网经 gwReplay (同 CloudAgentHub), 记下哪些真打到了网关
  const hubNet = gwReplay(async (i, init) => (hubCalls.push(`${init?.method ?? "GET"} ${new URL(String(i)).pathname.replace("/api/v1", "")}`), gw.net(i, init)));
  const svc = new CloudAgentService(env, t.sql, "t_gateway", hubNet, "t_sent", "t_delivery", ISSUER);
  const gateway = (await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1)).id;
  const cloud = { of: () => svc, ownerOf: (g: string) => (g === gateway ? ISSUER : null), bridges: null, ctx: null };
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: aspectHost(() => t.core, [{ id: CLOUD_AGENT_PLUGIN, svc: cloud, aspects: SESSION_SEND_ASPECTS }]) });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.joinProject("j:a", ISSUER, "admin");
  t.projects.place(ROOM, "j:a", 0);
  const boss = await ctx.store.issue(ISSUER, { kind: "local", name: "调度", scope: { kind: "room", channel: ROOM }, perms: ["read", "send", "dispatch"], ttlMs: 9e9 } as never);
  const hubMs: number[] = [];
  const hub = {
    fetch: async (req: Request) => {
      const t0 = performance.now();
      try {
        return await handleCtx(t.core, req, new URL(req.url));
      } finally {
        hubMs.push(performance.now() - t0);
      }
    },
  };
  const workerCalls: string[] = [];
  const workerNet = (async (i: RequestInfo | URL, init?: RequestInit) => (workerCalls.push(`${init?.method ?? "GET"} ${new URL(String(i)).pathname.replace("/api/v1", "")}`), gw.net(i, init))) as typeof fetch;
  const body = { gateway, agentId: "bot1", room: ROOM, name: "网关开发-白泽", workspace: false, readonly: true };
  const viaWorker = async () => {
    const req = new Request(HUB + PATH_CTX_DISPATCH_BRIDGE, { method: "POST", headers: { Authorization: `Bearer ${boss.token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const res = (await bridgeViaWorker(hub, req, new URL(req.url), new Headers(req.headers), workerNet))!;
    return { res, body: (await res.json()) as CtxDispatchBridged & { error?: string } };
  };
  return { t, gw, svc, ctx, gateway, hubMs, hubCalls, workerCalls, viaWorker };
}

const NEW_TALK = ["POST /accounts/a1/projects", "POST /accounts/a1/projects/p9/messages"];

test("经 Worker 调度接入: 建对话与发接入语在 Worker 里等, Hub 每拍不等网关; 回执照原路记送达与对话 (#1681)", async () => {
  const w = await world();
  const r = await w.viaWorker();
  assert.equal(r.res.status, 200, JSON.stringify(r.body));
  assert.equal(r.res.headers.get(HEADER_GW_JOB), null, "投递活不给调用方");
  assert.ok(r.body.grant.delivered, "回执里已送达");
  assert.deepEqual([r.body.grant.target?.accountId, r.body.grant.target?.projectId], ["a1", "p9"], "记下新对话");
  assert.equal(r.body.placed?.name, "网关开发-白泽");
  assert.deepEqual(w.workerCalls, NEW_TALK, "两把慢写只在 Worker 打; 没有盯梢的宿主不请网关盯");
  assert.ok(NEW_TALK.every((k) => !w.hubCalls.includes(k)), "Hub 没有再打这两把");
  assert.equal(w.hubMs.length, 2, "Hub 两拍: 接入与回执");
  assert.ok(w.hubMs.every((ms) => ms < SLOW_MS), `Hub 每拍 ${w.hubMs.map((x) => x.toFixed(0)).join(", ")} ms, 不等网关 ${SLOW_MS} ms`);
  const token = w.gw.sent[0]?.match(/hxc_[A-Za-z0-9_-]+/)?.[0];
  assert.ok(token, "接入语带新令牌");
  assert.equal((await w.ctx.store.bySecret(token!, null))?.id, r.body.grant.id, "令牌可用");
  assert.equal(w.ctx.store.grant(r.body.grant.id)?.delivered, r.body.grant.delivered, "送达落进令牌");
  assert.ok(await w.svc.sentOf(w.gateway, "m5"), "发送登记照原路记");
});

test("经 Worker 调度接入, 发接入语 402: 回 402, 刚颁的令牌收回, 名字改回, 记额度用完 (#1681)", async () => {
  const w = await world(true);
  const r = await w.viaWorker();
  assert.equal(r.res.status, 402, JSON.stringify(r.body));
  assert.equal(w.ctx.store.grants(ISSUER).filter((g) => g.kind === "cloud-user").length, 0, "令牌收回");
  const back = w.gw.ws.bots[0]!;
  assert.deepEqual([back.name, w.gw.ws.groups.find((x) => x.id === back.groupId)?.name], ["助理", "额度用完"], "改回原名, 402 照原路记额度用完并移出待命池 (#1158)");
  assert.ok(w.hubMs.every((ms) => ms < SLOW_MS), `Hub 每拍 ${w.hubMs.map((x) => x.toFixed(0)).join(", ")} ms`);
});

test("不经 Worker (直连 Hub 的老路径) 照旧一次做完 (#1681)", async () => {
  const w = await world();
  const req = new Request(HUB + PATH_CTX_DISPATCH_BRIDGE, { method: "POST", headers: { Authorization: `Bearer ${(await w.ctx.store.issue(ISSUER, { kind: "local", name: "调度2", scope: { kind: "room", channel: ROOM }, perms: ["read", "send", "dispatch"], ttlMs: 9e9 } as never)).token}` }, body: JSON.stringify({ gateway: w.gateway, agentId: "bot1", room: ROOM, name: "网关开发-白泽", workspace: false, readonly: true }) });
  const res = await handleCtx(w.t.core, req, new URL(req.url));
  const body = (await res.json()) as CtxDispatchBridged;
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(res.headers.get(HEADER_GW_JOB), null);
  assert.equal(body.grant.target?.projectId, "p9");
  assert.ok(NEW_TALK.every((k) => w.hubCalls.includes(k)), "Hub 自己投");
});
