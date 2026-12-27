import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxDispatchBridgeReq, CtxGrant, CtxPerm, CtxRenewAudit } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { CtxStore } from "../src/ctx/store";
import { WHY_TOPIC } from "../src/ctx/bridge-anchor";
import { listRenew, noteRenew, RENEW_KEEP_MS, RENEW_LIST_MAX } from "../src/ctx/renew-audit";
import { renewedRoute } from "../src/ctx/stale-route";
import { memSql } from "./sql";

// #2142 (议题 #30314, #2107 遗留): 调度复用旧接入进新议题或需重接时自动收回旧令牌新接 (renewed), 每次落一行审计,
// 带旧令牌, 新令牌, 颁发人, Agent 账号, 群议题, 原因, 时间, 结果; GET /ctx/agents/renewed 按颁发人查, 可按令牌 id 过滤
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_in";
const PLACE_FAIL = "移组改名这步挂了";
const URL0 = new URL("https://aioa.example.com");

function fakeGateway() {
  const ws = {
    groups: [{ id: "g_root_aioa", name: "AIOA使用中" }, { id: "g1", name: "调度中", parentId: "g_root_aioa" }],
    bots: [{ id: "bot2", name: "服务端-乙", groupId: "g1", activeAccountId: "a2" }],
    accounts: { a2: { id: "a2", handle: "two@x.com", platform: "hark" } },
  };
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/api/v1", "")}`;
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "GET /quota") return Response.json({ ok: true, quotas: [{ accountId: "a2", quota: { dailyUsed: 10, dailyLimit: 100 } }] });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  }) as typeof globalThis.fetch;
}

async function setup() {
  const sql = memSql();
  const svcs = new Map<string, CloudAgentService>();
  const fetch = fakeGateway();
  const of = (uid: string) => svcs.get(uid) ?? (svcs.set(uid, new CloudAgentService(env, sql, "t_gateway", fetch, "t_sent", "t_delivery", uid)), svcs.get(uid)!);
  const mine = (await of(ISSUER).add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1)).id;
  const hub = { of, ownerOf: (g: string) => (g === mine ? ISSUER : null) };
  const store = new CtxStore(memSql());
  const aspects = (p: string) => (p === "ctx.dispatch.place" ? [{ plugin: "t", run: () => Promise.reject(new Error(PLACE_FAIL)) }] : p === "ctx.dispatch.unplace" ? [{ plugin: "t", run: async () => null }] : []);
  const core = { l2a: { on: () => true, get: () => hub, aspects }, ctx: { store, revoked: () => undefined } } as never;
  const grant = (perms: CtxPerm[]): CtxGrant => ({ id: "ctx_disp", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms, triggers: ["mention"], prefix: "", created: 1, expires: 9e15 });
  const old = async (topic: number) => {
    const r = await store.issue(ISSUER, { kind: "cloud-user", name: "服务端-乙", scope: { kind: "room", channel: "1", topic }, perms: ["read", "send"], ttlMs: 86_400_000 });
    const g = { ...store.grant(r.grant.id)!, target: { gateway: mine, agentId: "bot2", accountId: "a2", projectId: "p_connect" }, anchor: "p_connect", delivered: 1, joined: 2 };
    store.update(g);
    return g;
  };
  return { core, store, grant, old, mine };
}

const bridge = async (t: Awaited<ReturnType<typeof setup>>, topic: number) => {
  const { bridgeCore } = await import("../src/ctx/dispatch");
  const req: CtxDispatchBridgeReq = { gateway: t.mine, agentId: "bot2", room: "1", topic, name: "服务端-乙", readonly: true };
  return bridgeCore(t.core, URL0)({ grant: t.grant(["read", "dispatch"]), req });
};

const row = (o: Partial<CtxRenewAudit>): CtxRenewAudit => ({ at: 1, uid: ISSUER, oldGid: "ctx_a", newGid: "ctx_b", gateway: "gw", agentId: "bot2", accountId: "a2", name: "服务端-乙", room: "1", topic: 2, fromTopic: 1, why: WHY_TOPIC, ok: true, ...o });

test("复用旧接入进新议题: 收回旧令牌后新接没成也落一行, 带旧令牌, 账号, 群议题与原议题, 原因, 失败原因", async () => {
  const t = await setup();
  const g = await t.old(27878);
  await assert.rejects(bridge(t, 29147), (e: Error) => e.message.includes(PLACE_FAIL));
  assert.equal(t.store.grant(g.id), null, "旧接入已收回");
  const [a, ...rest] = listRenew(t.store.sql, ISSUER);
  assert.equal(rest.length, 0);
  assert.deepEqual({ ...a!, at: 0, error: undefined }, { at: 0, uid: ISSUER, oldGid: g.id, newGid: "", gateway: t.mine, agentId: "bot2", accountId: "a2", name: "服务端-乙", room: "1", topic: 29147, fromTopic: 27878, why: WHY_TOPIC, ok: false, error: undefined });
  assert.match(a!.error!, new RegExp(PLACE_FAIL));
  assert.ok(Date.now() - a!.at < 60_000);
});

test("同议题原样复用不是重接, 不落审计", async () => {
  const t = await setup();
  const g = await t.old(27878);
  const out = await bridge(t, 27878);
  assert.equal(out.grant.id, g.id);
  assert.deepEqual(listRenew(t.store.sql, ISSUER), []);
});

test("GET /ctx/agents/renewed: 只回颁发人自己的, 新的在前; gid 命中旧令牌或新令牌; 没有 dispatch 403", async () => {
  const t = await setup();
  const sql = t.store.sql;
  noteRenew(sql, row({ at: 10, oldGid: "ctx_a", newGid: "ctx_b" }));
  noteRenew(sql, row({ at: 20, oldGid: "ctx_b", newGid: "ctx_c" }));
  noteRenew(sql, row({ at: 30, uid: "u_other", oldGid: "ctx_x", newGid: "ctx_y" }));
  const get = async (qs: string, perms: CtxPerm[] = ["read", "dispatch"]) =>
    ((await renewedRoute({ core: t.core, grant: t.grant(perms), url: new URL(`/api/v1/ctx/agents/renewed${qs}`, URL0), params: [], req: new Request(URL0) } as never).json()) as { renewed: CtxRenewAudit[] }).renewed;
  assert.deepEqual((await get("")).map((x) => [x.oldGid, x.newGid]), [["ctx_b", "ctx_c"], ["ctx_a", "ctx_b"]]);
  assert.deepEqual((await get("?gid=ctx_b")).map((x) => x.at), [20, 10], "旧或新是它都算");
  assert.deepEqual((await get("?gid=ctx_c&limit=1")).map((x) => x.newGid), ["ctx_c"]);
  assert.deepEqual(await get("?gid=ctx_x"), [], "别人的看不到");
  assert.throws(() => renewedRoute({ core: t.core, grant: t.grant(["read"]), url: URL0, params: [], req: new Request(URL0) } as never), (e: { status?: number }) => e.status === 403);
});

test("留 90 天, limit 封顶", async () => {
  const t = await setup();
  const sql = t.store.sql;
  noteRenew(sql, row({ at: 1, oldGid: "ctx_old" }));
  noteRenew(sql, row({ at: 2 + RENEW_KEEP_MS, oldGid: "ctx_new" }));
  assert.deepEqual(listRenew(sql, ISSUER).map((x) => x.oldGid), ["ctx_new"], "超期的随下一次写删掉");
  for (let i = 0; i < RENEW_LIST_MAX + 5; i++) noteRenew(sql, row({ at: 3 + RENEW_KEEP_MS + i }));
  assert.equal(listRenew(sql, ISSUER, { limit: 9999 }).length, RENEW_LIST_MAX);
});
