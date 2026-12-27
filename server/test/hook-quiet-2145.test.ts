import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_PLUGIN } from "@hx-aioa/protocol";
import { hookQuiet } from "../src/cloud-agent/hook-kind";
import { HEADER_HOOK_QUIET, HOOK_QUIET_MS, HookQuietCache, hookViaWorker, type HookQuiet } from "../src/cloud-agent/hook-worker";
import type { Core } from "../src/core";

// #2145: 不是桥接会话的 run.started, Hub 回包头给时限, Worker 时限内同会话的 run.started 当场回 200 不进主 DO
const ORIGIN = "https://aioa.test";
const GW = "6da3323d";
const URL_HOOK = `${ORIGIN}/api/v1/cloud-agent/hook/${GW}`;
const T0 = 1_798_300_000_000;
const ACC = "acc1", PROJ = "p-manual";
const started = (o: Record<string, unknown> = {}) => ({ type: "run.started", replyTo: "hark_m1", accountId: ACC, projectId: PROJ, ...o });

type Grant = { id: string; uid: string; expires: number; target?: { gateway: string; agentId: string; projectId?: string } };
function core(o: { grants?: Grant[]; sessions?: { gid: string; account: string; project: string }[]; bridged?: string[] } = {}) {
  const store = {
    grants: (uid: string) => (o.grants ?? []).filter((g) => g.uid === uid),
    bridgeByMid: (gw: string, mid: string) => (gw === GW && (o.bridged ?? []).includes(mid) ? { gid: "g", mid } : null),
    sql: { exec: (_q: string, acc: string, proj: string) => ({ toArray: () => (o.sessions ?? []).filter((s) => s.account === acc && s.project === proj).map((s) => ({ gid: s.gid })) }) },
  };
  const cloud = { ownerOf: () => "u" };
  return { l2a: { on: () => true, get: (id: string) => (id === CLOUD_AGENT_PLUGIN ? cloud : undefined) }, ctx: { store } } as unknown as Core;
}
const bridgeGrant = (o: Partial<Grant> = {}): Grant => ({ id: "gb", uid: "u", expires: T0 + 1e9, target: { gateway: GW, agentId: "a" }, ...o });

test("Hub: 手动会话的 run.started 给时限; 桥接目标, 群记着的会话, 对上转发, 别的种类, 没带会话都不给", () => {
  assert.deepEqual(hookQuiet(core(), GW, started(), T0), { accountId: ACC, projectId: PROJ, until: T0 + HOOK_QUIET_MS });
  assert.equal(hookQuiet(core({ grants: [bridgeGrant({ target: { gateway: GW, agentId: "a", projectId: PROJ } })] }), GW, started(), T0), null, "接入目标指着它");
  assert.equal(hookQuiet(core({ grants: [bridgeGrant()], sessions: [{ gid: "gb", account: ACC, project: PROJ }] }), GW, started(), T0), null, "群记着它");
  assert.equal(hookQuiet(core({ bridged: ["m1"] }), GW, started(), T0), null, "去掉来源前缀后对上转发");
  assert.equal(hookQuiet(core({ bridged: ["hark_m1"] }), GW, started(), T0), null);
  assert.notEqual(hookQuiet(core({ grants: [bridgeGrant({ expires: T0 - 1, target: { gateway: GW, agentId: "a", projectId: PROJ } })] }), GW, started(), T0), null, "过期的接入不算");
  assert.notEqual(hookQuiet(core({ grants: [bridgeGrant({ target: { gateway: "other", agentId: "a", projectId: PROJ } })], sessions: [{ gid: "gb", account: ACC, project: PROJ }] }), GW, started(), T0), null, "别的网关的接入不算");
  for (const b of [{ ...started(), type: "run.failed" }, { ...started(), type: "message.completed" }, started({ via: "hxoad" }), started({ projectId: "" }), null]) assert.equal(hookQuiet(core(), GW, b, T0), null);
});

function rig(quiet: HookQuiet | null) {
  const into: string[] = [];
  const hub = {
    async fetch(req: Request): Promise<Response> {
      into.push(await req.text());
      const res = Response.json({ ok: true });
      if (quiet) res.headers.set(HEADER_HOOK_QUIET, JSON.stringify(quiet));
      return res;
    },
  };
  const qc = new HookQuietCache();
  const net = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
  const send = async (body: unknown, now = T0) => {
    const req = new Request(URL_HOOK, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", "User-Agent": "node" } });
    const res = (await hookViaWorker(hub, req, new URL(URL_HOOK), new Headers(req.headers), undefined, net, now, undefined, qc))!;
    return { status: res.status, leaked: res.headers.has(HEADER_HOOK_QUIET) };
  };
  return { into, qc, send };
}

test("Worker: Hub 说安静后同会话的 run.started 当场回 200 不进 Hub, 内部头不出 Worker", async () => {
  const r = rig({ accountId: ACC, projectId: PROJ, until: T0 + HOOK_QUIET_MS });
  assert.deepEqual(await r.send(started()), { status: 200, leaked: false });
  assert.deepEqual(await r.send(started({ replyTo: "hark_m2" })), { status: 200, leaked: false });
  assert.equal(r.into.length, 1, "第二条不进 Hub");
});

test("Worker: 完成回调, run.failed, 别的会话, 时限过了都照进 Hub", async () => {
  const r = rig({ accountId: ACC, projectId: PROJ, until: T0 + HOOK_QUIET_MS });
  await r.send(started());
  await r.send({ type: "message.completed", replyTo: "hark_m1", accountId: ACC, projectId: PROJ, status: "done" });
  await r.send({ ...started(), type: "run.failed" });
  await r.send(started({ projectId: "p-other" }));
  await r.send(started(), T0 + HOOK_QUIET_MS);
  assert.equal(r.into.length, 5);
});

test("Worker: Hub 不给提示或提示不全就不记", async () => {
  for (const q of [null, { accountId: ACC, projectId: "", until: T0 + 1 } as HookQuiet]) {
    const r = rig(q);
    await r.send(started());
    await r.send(started());
    assert.equal(r.into.length, 2);
  }
});
