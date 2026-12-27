import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxDispatchBridgeReq, CtxGrant, CtxPerm } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { CtxStore } from "../src/ctx/store";
import { anchorOf, offAnchor, staleWhy, WHY_LOST, WHY_NEW, WHY_OTHER, WHY_REFUSED, WHY_TOPIC } from "../src/ctx/bridge-anchor";
import { memSql } from "./sql";

// #2107 (议题 #29147 P0): 旧接入复用进新议题仍拒接。直送过接入说明的群范围桥接, 活只进接入说明送到的那个上游对话;
// 复用进别的议题 / 失锚 / 拒接过的不原样复用, 收回旧接入照新接走 (新开会话直送接入说明); 存量污染接入服务端批量标记与收回
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_in";
const ISSUED = "新接到了移组改名这步";
const URL0 = new URL("https://aioa.example.com");

function fakeGateway() {
  const ws = {
    groups: [{ id: "g_root_aioa", name: "AIOA使用中" }, { id: "g1", name: "调度中", parentId: "g_root_aioa" }, { id: "g_root_idle", name: "未使用" }],
    bots: [{ id: "bot2", name: "服务端-乙", groupId: "g1", activeAccountId: "a2" }],
    accounts: { a2: { id: "a2", handle: "two@x.com", platform: "hark" } },
  };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/api/v1", "")}`;
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "GET /quota") return Response.json({ ok: true, quotas: [{ accountId: "a2", quota: { dailyUsed: 10, dailyLimit: 100 } }] });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return fetch as typeof globalThis.fetch;
}

async function setup() {
  const sql = memSql();
  const svcs = new Map<string, CloudAgentService>();
  const fetch = fakeGateway();
  const of = (uid: string) => svcs.get(uid) ?? (svcs.set(uid, new CloudAgentService(env, sql, "t_gateway", fetch, "t_sent", "t_delivery", uid)), svcs.get(uid)!);
  const mine = (await of(ISSUER).add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1)).id;
  const hub = { of, ownerOf: (g: string) => (g === mine ? ISSUER : null) };
  // 走到移组改名 (只有新接才走到, 复用与劝导都在它前面返回) 就停住, 记下派的什么
  const asked: CtxDispatchBridgeReq[] = [];
  const revoked: string[] = [];
  const store = new CtxStore(memSql());
  const aspects = (p: string) =>
    p === "agent.grant.revoke" ? [{ plugin: "t", run: (x: { grant: CtxGrant }, next: () => unknown) => (revoked.push(x.grant.id), next()) }] :
    p === "ctx.dispatch.bridge" ? [{ plugin: "t", run: (x: { req: CtxDispatchBridgeReq }, next: () => unknown) => (asked.push(x.req), next()) }] :
    p === "ctx.dispatch.place" ? [{ plugin: "t", run: () => Promise.reject(new Error(ISSUED)) }] : p === "ctx.dispatch.unplace" ? [{ plugin: "t", run: async () => null }] : [];
  const core = { l2a: { on: () => true, get: () => hub, aspects }, ctx: { store, revoked: () => undefined } } as never;
  const grant = (perms: CtxPerm[]): CtxGrant => ({ id: "ctx_disp", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms, triggers: ["mention"], prefix: "", created: 1, expires: 9e15 });
  // 经网关桥接进来, 已报到空闲的旧接入; o 盖掉接入说明的记法
  const old = async (o: Partial<CtxGrant>, topic?: number) => {
    const r = await store.issue(ISSUER, { kind: "cloud-user", name: "服务端-乙", scope: { kind: "room", channel: "1", ...(topic ? { topic } : {}) }, perms: ["read", "send"], ttlMs: 86_400_000 });
    const g = { ...store.grant(r.grant.id)!, target: { gateway: mine, agentId: "bot2", accountId: "a2", projectId: "p_connect" }, delivered: 1, joined: 2, ...o };
    store.update(g);
    return g;
  };
  return { core, store, asked, revoked, grant, old, mine };
}

const run = async (t: Awaited<ReturnType<typeof setup>>, topic: number | undefined, readonly = true) => {
  const { bridgeCore } = await import("../src/ctx/dispatch");
  const { aop } = await import("../src/aop/run");
  const req: CtxDispatchBridgeReq = { gateway: t.mine, agentId: "bot2", room: "1", ...(topic ? { topic } : {}), name: "服务端-乙", ...(readonly ? { readonly: true as const } : { workspace: true as const }) };
  return aop.run(t.core, "ctx.dispatch.bridge", { grant: t.grant(["read", "dispatch"]), req }, bridgeCore(t.core, URL0));
};

test("复用旧接入进新议题 (17:11 那条): 不原样复用, 收回旧接入照新接走 (新开会话直送接入说明)", async () => {
  const t = await setup();
  const g = await t.old({ anchor: "p_connect" }, 27878);
  await assert.rejects(run(t, 29147), (e: Error) => e.message.includes(ISSUED), "走到新接");
  assert.equal(t.store.grant(g.id), null, "旧接入已收回");
  assert.deepEqual(t.revoked, [g.id]);
  assert.deepEqual([t.asked.length, t.asked[0]!.topic], [1, 29147]);
});

test("同议题复用: 接入说明的对话还在就原样复用, 不发接入说明不收回", async () => {
  const t = await setup();
  const g = await t.old({ anchor: "p_connect" }, 27878);
  const out = await run(t, 27878);
  assert.deepEqual([out.grant.id, out.reused, out.grant.target?.projectId], [g.id, { from: 27878 }, "p_connect"]);
  assert.deepEqual(t.revoked, []);
});

test("存量污染接入同议题也不复用: 失锚的老接入 (换过议题清了对话) 与拒接过的, 收回重接", async () => {
  const lost = await setup();
  const { projectId: _p, ...target } = { gateway: lost.mine, agentId: "bot2", accountId: "a2", projectId: "" };
  const g = await lost.old({ target }, 27878);
  await assert.rejects(run(lost, 27878), (e: Error) => e.message.includes(ISSUED));
  assert.equal(lost.store.grant(g.id), null, "失锚的收回");
  const other = await setup();
  const h = await other.old({ inits: ["p_connect", "p_new"], target: { gateway: other.mine, agentId: "bot2", accountId: "a2", projectId: "p_new" } }, 27878);
  assert.equal(staleWhy(other.core, h), WHY_OTHER, "#2062 起换议题后新开的对话 (只收过 agent-init) 不是接入说明的对话");
});

test("anchorOf / offAnchor 判定表: 直送记 anchor; 老令牌按 inits 第一项, 再按接入目标; 没直送过的不管", () => {
  const base = { kind: "cloud-user", scope: { kind: "room", channel: "1" }, delivered: 1, target: { gateway: "gw", agentId: "a", accountId: "acc", projectId: "p1" } } as CtxGrant;
  assert.equal(anchorOf({ ...base, anchor: "p0" }), "p0");
  assert.equal(anchorOf({ ...base, inits: ["p2", "p3"] }), "p2");
  assert.equal(anchorOf(base), "p1");
  assert.equal(anchorOf({ ...base, target: { gateway: "gw", agentId: "a", accountId: "acc" } }), undefined, "换过议题清了对话的老接入失锚");
  assert.equal(anchorOf({ ...base, delivered: undefined }), undefined);
  assert.equal(offAnchor(base, "p1"), "");
  assert.equal(offAnchor(base, ""), WHY_NEW, "新开对话");
  assert.equal(offAnchor(base, "p9"), WHY_OTHER);
  assert.equal(offAnchor({ ...base, target: { gateway: "gw", agentId: "a", accountId: "acc" } }, ""), WHY_LOST);
  assert.equal(offAnchor({ ...base, delivered: undefined }, ""), "", "复制提示词接入的照 #2062 补 agent-init");
  assert.equal(offAnchor({ ...base, scope: { kind: "workspace", workspace: "w" } } as CtxGrant, ""), "", "范围令牌每群一个对话不在内");
  assert.equal(offAnchor({ ...base, stale: { at: 1, why: WHY_REFUSED } }, "p1"), WHY_REFUSED, "标过需重接的接入说明对话也不发");
  assert.match(WHY_TOPIC, /新开会话/);
});

test("换议题跟回 (#2087) 与回群: 直送过接入说明的留在那个对话, 没直送过的照旧清掉对话", async () => {
  const { moveBridge } = await import("../src/ctx/pool");
  const t = await setup();
  const g = await t.old({ anchor: "p_connect" }, 27878);
  assert.equal(moveBridge(t.core, g, "1", 29147).target?.projectId, "p_connect");
  const h = await t.old({ delivered: undefined }, 27878);
  assert.equal(moveBridge(t.core, h, "1", 29147).target?.projectId, undefined);
});

test("存量污染接入批量体检: GET 只列, POST 标需重接, POST revoke 收回; 拒接过的也算; 好的不动", async () => {
  const { staleList, staleSweep } = await import("../src/ctx/stale-route");
  const { noteFail } = await import("../src/ctx/dispatch-fail");
  const t = await setup();
  const good = await t.old({ anchor: "p_connect", name: "好的" }, 1);
  const { projectId: _p, ...target } = { gateway: t.mine, agentId: "bot2", accountId: "a2", projectId: "" };
  const lost = await t.old({ target, name: "失锚" }, 2);
  const refused = await t.old({ anchor: "p_connect", name: "拒接过", target: { gateway: t.mine, agentId: "bot3", accountId: "a3", projectId: "p_connect" } }, 3);
  await noteFail(t.core, refused, { room: "1", seq: 3, reason: "它回复拒绝接活", decline: "policy_refused", said: "Hark 不支持从外部看板接活" });
  const req = (method: string, body?: unknown) => ({ core: t.core, grant: t.grant(["read", "dispatch"]), url: URL0, params: [], req: new Request(URL0, { method, ...(body ? { body: JSON.stringify(body) } : {}) }) }) as never;
  const listed = (await (await staleList(req("GET"))).json()) as { stale: { id: string; why: string; revoked?: boolean }[] };
  assert.deepEqual(listed.stale.map((x) => [x.id, x.why]).sort(), [[lost.id, WHY_LOST], [refused.id, WHY_REFUSED]].sort());
  assert.equal(t.store.grant(lost.id)!.stale, undefined, "GET 只列不写");
  await staleSweep(req("POST", {}));
  assert.ok(t.store.grant(lost.id)!.stale, "POST 标需重接");
  assert.equal(t.store.grant(good.id)!.stale, undefined);
  const swept = (await (await staleSweep(req("POST", { revoke: true }))).json()) as { stale: { id: string; revoked?: boolean }[] };
  assert.deepEqual(swept.stale.map((x) => x.revoked), [true, true]);
  assert.equal(t.store.grant(lost.id), null);
  assert.equal(t.store.grant(refused.id), null);
  assert.ok(t.store.grant(good.id), "好的不动");
});
