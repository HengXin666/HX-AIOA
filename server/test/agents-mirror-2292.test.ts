import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxGrant } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { AgentsMirrorPush, CTX_AGENTS_TAG } from "../src/ctx/agents-mirror";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #2292: 人员池镜像只看颁发人与有没有 dispatch; 同一颁发人的几条上游连接一轮只算一份, 各连接收到的帧不变
const ISSUER = "u_in";
const HOUR = 3_600_000;

test("#2292 同一颁发人 3 条带标签连接: 一轮只算一份镜像, 3 条都推到同一帧; 再推一轮没变的不重发", async () => {
  const gwFetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    if (path === "/workspace") return Response.json({ ok: true, workspace: { groups: [], bots: [], accounts: {} } });
    return Response.json({ ok: true });
  }) as typeof fetch;
  const svc = new CloudAgentService({ TOKEN_SECRET: "s" } as never, memSql(), "t_gateway", gwFetch, "t_sent", "t_delivery", ISSUER);
  await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const store = new CtxStore(memSql());
  let lists = 0;
  const list = svc.list.bind(svc);
  svc.list = () => (lists++, list());
  const hub = { of: () => svc, ownerOf: () => ISSUER };
  const core = { l2a: { on: () => true, get: () => hub, aspects: () => [] }, ctx: { store }, store: { bySeq: () => null, byDedupePrefix: async () => [] } } as never;
  const grants: CtxGrant[] = [];
  for (const name of ["调度-甲", "调度-乙", "调度-丙"]) {
    const r = await store.issue(ISSUER, { kind: "local", name, scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], ttlMs: 24 * HOUR } as never);
    grants.push(store.grant(r.grant.id)!);
  }
  const sent = new Map<string, string[]>();
  const sockets = grants.map((g) => {
    const box: string[] = [];
    sent.set(g.id, box);
    return { deserializeAttachment: () => ({ ctx: g.id }), send: (s: string) => void box.push(s), readyState: 1 } as unknown as WebSocket;
  });
  const push = new AgentsMirrorPush(() => core, { getWebSockets: (tag?: string) => (tag === CTX_AGENTS_TAG ? sockets : []) });
  await push.poke();
  assert.equal(lists, 1, "3 把同颁发人的令牌一轮只算一份镜像");
  const bodies = grants.map((g) => sent.get(g.id)!);
  for (const b of bodies) assert.equal(b.length, 1, "每条连接都推到");
  const strip = (s: string) => JSON.stringify({ ...JSON.parse(s), ts: 0 });
  assert.ok(JSON.parse(bodies[0]![0]!).mirror, "有 dispatch 给镜像");
  assert.equal(strip(bodies[1]![0]!), strip(bodies[0]![0]!));
  assert.equal(strip(bodies[2]![0]!), strip(bodies[0]![0]!));
  (push as unknown as { dirty: boolean }).dirty = true;
  await push.poke();
  assert.equal(lists, 2, "再脏一轮仍只算一份");
  for (const b of bodies) assert.equal(b.length, 1, "没变的不重发");
});
