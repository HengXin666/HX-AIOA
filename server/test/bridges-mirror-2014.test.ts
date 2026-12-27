import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxBridgesOf, type CtxBridges, type CtxGrant } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { agentsMirrorOf } from "../src/ctx/agents-mirror-of";
import { bridges } from "../src/ctx/bridges";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #2014: 读副本用人员池镜像的 bridges 照协议 ctxBridgesOf 合成 GET /ctx/bridges, 与主 DO 回应逐字一致 (派活状态变了不必回落)
const ISSUER = "u_in";
const ROOM = "1";
const HOUR = 3_600_000;
const gwFetch = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input)).pathname.replace("/api/v1", "");
  if (path === "/workspace") return Response.json({ ok: true, workspace: { groups: [], bots: [], accounts: {} } });
  return Response.json({ ok: true });
}) as typeof fetch;

test("#2014 镜像合成的桥接监控与主 DO GET /ctx/bridges 一致: 在跑, 失败, 待报到, 带议题; 过期的不列", async () => {
  const svc = new CloudAgentService({ TOKEN_SECRET: "s" } as never, memSql(), "t_gateway", gwFetch, "t_sent", "t_delivery", ISSUER);
  const gw = (await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1)).id;
  const store = new CtxStore(memSql());
  const core = { l2a: { on: () => true, get: () => ({ of: () => svc, ownerOf: () => ISSUER }), aspects: () => [] }, ctx: { store }, store: { bySeq: () => null, byDedupePrefix: async () => [] } } as never;
  const grant: CtxGrant = { id: "ctx_pm", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: ROOM }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const mk = async (name: string, agentId: string, topic?: number, join = true) => {
    const r = await store.issue(ISSUER, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: ROOM, ...(topic ? { topic } : {}) }, perms: ["read"], mention: { mode: "all" }, ttlMs: 24 * HOUR });
    store.update({ ...store.grant(r.grant.id)!, target: { gateway: gw, agentId, accountId: "a" } });
    if (join) store.join(store.grant(r.grant.id)!);
    return store.grant(r.grant.id)!;
  };
  const a = await mk("前端-甲", "bot1", 7);
  const b = await mk("后端-乙", "bot2");
  await mk("待报到-丙", "bot3", undefined, false);
  const now = Date.now();
  store.bridge({ gid: a.id, seq: 4520, room: ROOM, gateway: gw, mid: "m1", state: "forwarded", reason: "", at: now - 60_000, done: 0 });
  store.bridgeDoing({ gid: a.id, seq: 4520, room: ROOM, gateway: gw, mid: "m1", state: "forwarded", reason: "", at: now - 60_000, done: 0 }, "正在读代码");
  store.bridge({ gid: b.id, seq: 4521, room: ROOM, gateway: gw, mid: "m2", state: "failed", reason: "投递失败", at: now - 120_000, done: now - 100_000 });
  const hub = (await (await bridges({ core, grant, url: new URL("https://x/api/v1/ctx/bridges"), params: [], req: new Request("https://x") } as never)).json()) as CtxBridges;
  const f = await agentsMirrorOf(core, grant, now);
  const relay = ctxBridgesOf(JSON.parse(JSON.stringify(f.mirror!.bridges)), hub.now);
  assert.deepEqual(relay, hub);
  assert.deepEqual(hub.bridges.map((x) => x.state).sort(), ["error", "pending", "working"]);
  assert.equal(hub.bridges.find((x) => x.id === a.id)?.reason, "正在读代码");
  assert.deepEqual(ctxBridgesOf(JSON.parse(JSON.stringify(f.mirror!.bridges)), now + 25 * HOUR).bridges, [], "过期的不列");
});
