import assert from "node:assert/strict";
import { test } from "node:test";
import { CONNECT_OPTIONS, type CtxAgents, type CtxDispatched, type CtxDispatchReply, type CtxGrant, type CtxPerm } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { agents, dispatch, dispatchReply } from "../src/ctx/dispatch";
import { ApiFail } from "../src/http";
import { memSql } from "./sql";

// #861: 外接令牌有 dispatch 权限才能看见并调度颁发人网关里的云 Agent; 只碰颁发人自己的网关
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_in";
const OTHER = "u_other";

function fakeGateway() {
  const sent: Array<{ path: string; text: string }> = [];
  const messages = [{ id: "m1", role: "user", text: "做 A", createdAt: 1 }] as Array<Record<string, unknown>>;
  const ws = { groups: [{ id: "g1", name: "工作" }], bots: [{ id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1", activityBusy: true, activityText: "正在搜索" }], accounts: { a1: { id: "a1", handle: "me@x.com" } } };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const k = `${init?.method ?? "GET"} ${path}`;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "GET /accounts/a1/quota") return Response.json({ ok: true, accountId: "a1", quota: { dailyUsed: 40, dailyLimit: 100 } });
    if (k === "POST /bots/bot1/messages") return (sent.push({ path, text: body.text }), Response.json({ ok: true, messageId: "m1", accountId: "a1", projectId: "p1" }));
    if (k === "POST /accounts/a1/projects") return Response.json({ ok: true, project: { id: "p9", title: body.title } });
    if (k === "POST /accounts/a1/projects/p9/messages") return (sent.push({ path, text: body.text }), Response.json({ ok: true, messageId: "m5" }));
    if (k === "GET /accounts/a1/projects/p1/messages") return Response.json({ ok: true, messages });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { sent, messages, fetch: fetch as typeof globalThis.fetch };
}

async function setup() {
  const gw = fakeGateway();
  const sql = memSql();
  const svcs = new Map<string, CloudAgentService>();
  const of = (uid: string) => svcs.get(uid) ?? (svcs.set(uid, new CloudAgentService(env, sql, "t_gateway", gw.fetch, "t_sent", "t_delivery", uid)), svcs.get(uid)!);
  const mine = await of(ISSUER).add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const theirs = await of(OTHER).add({ name: "别人的", base: "https://gw.example.com", token: "tok" }, 1);
  const hub = { of, ownerOf: (g: string) => (g === mine.id ? ISSUER : g === theirs.id ? OTHER : null) };
  const send = SESSION_SEND_ASPECTS["agent.session.send"]!;
  const core = {
    l2a: {
      on: () => true,
      get: () => hub,
      aspects: (p: string) => (p === "agent.session.send" ? [{ plugin: "cloud", run: (x: never, next: never) => send(hub as never, { point: "agent.session.send", input: x }, next, {} as never) }] : []),
    },
  } as never;
  const grant = (perms: CtxPerm[]): CtxGrant => ({ id: "ctx_1", name: "本地 Claude", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms, triggers: ["mention"], prefix: "", created: 1, expires: 9e15 });
  const req = (g: CtxGrant, method: string, path: string, body?: unknown, params: string[] = []) => {
    const url = new URL(`https://aioa.example.com${path}`);
    return { core, grant: g, url, params, req: new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) }) } as never;
  };
  return { gw, mine: mine.id, theirs: theirs.id, grant, req, of };
}

const forbidden = (e: unknown) => e instanceof ApiFail && e.status === 403;
const read = async <T>(r: Response): Promise<T> => (await r.json()) as T;

test("有 dispatch: 列出颁发人自己网关的 Agent (忙闲, 额度), 发活, 按 messageId 取回复", async () => {
  const t = await setup();
  const g = t.grant(["read", "dispatch"]);
  const list = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?quota=1")));
  assert.deepEqual(list.agents, [{ gateway: t.mine, gatewayName: "VPS", agentId: "bot1", name: "助理", accountId: "a1", busy: true, activity: "正在搜索", quotaLeft: 60 }], "只有颁发人的网关");
  const sent = await read<CtxDispatched>(await dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot1", text: "做 A" })));
  assert.deepEqual(sent, { messageId: "m1", gateway: t.mine, agentId: "bot1", accountId: "a1", projectId: "p1" });
  let r = await read<CtxDispatchReply>(await dispatchReply(t.req(g, "GET", "/api/v1/ctx/dispatch/m1", undefined, ["m1"])));
  assert.equal(r.pending, true, "还没回");
  t.gw.messages.push({ id: "m2", role: "assistant", text: "A 做完了", createdAt: 2, replyTo: "m1", jobStatus: "done" });
  r = await read<CtxDispatchReply>(await dispatchReply(t.req(g, "GET", "/api/v1/ctx/dispatch/m1", undefined, ["m1"])));
  assert.equal(r.text, "A 做完了");
  const fresh = await read<CtxDispatched>(await dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot1", text: "做 B", fresh: true })));
  assert.deepEqual([fresh.accountId, fresh.projectId, fresh.messageId], ["a1", "p9", "m5"], "新开对话");
});

test("没有 dispatch 权限 403; 别人的网关 403; 别人网关的派活取不到", async () => {
  const t = await setup();
  const no = t.grant(["read", "send"]);
  await assert.rejects(agents(t.req(no, "GET", "/api/v1/ctx/agents")), forbidden);
  await assert.rejects(dispatch(t.req(no, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot1", text: "x" })), forbidden);
  await assert.rejects(dispatchReply(t.req(no, "GET", "/api/v1/ctx/dispatch/m1", undefined, ["m1"])), forbidden);
  const g = t.grant(["dispatch"]);
  await assert.rejects(dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.theirs, agentId: "bot1", text: "x" })), forbidden);
  assert.equal(t.gw.sent.length, 0, "什么也没发");
  await t.of(OTHER).send(t.theirs, "bot1", "别人发的");
  await assert.rejects(dispatchReply(t.req(g, "GET", "/api/v1/ctx/dispatch/m1", undefined, ["m1"])), (e: unknown) => e instanceof ApiFail && e.status === 404);
});

test("接入窗口: dispatch 可选但默认不勾", () => {
  const perms = CONNECT_OPTIONS.local.find((o) => o.id === "perms")!;
  assert.ok(perms.choices.some((c) => c.value === "dispatch"));
  assert.ok(!perms.initial.includes("dispatch"));
});
