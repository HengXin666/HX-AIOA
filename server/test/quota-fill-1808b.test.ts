import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxAgents, CtxGrant } from "@hx-aioa/protocol";
import { resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import { noteWholeQuota, QUOTA_RETRY_MS, quotaDueAt, resetKnownQuota } from "../src/cloud-agent/quota-known";
import { CloudAgentService } from "../src/cloud-agent/service";
import { agentsFill, agentsRoute, agentsViaWorker, GwLateStore } from "../src/ctx/agents-route";
import { GwNextCache } from "../src/ctx/agents-next";
import { gwReplay } from "../src/cloud-agent/gw-prefetch";
import { FILL_MAX, resetFill } from "../src/ctx/quota-fill";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1808 第三刀: Worker 交回的补读不被人员池里的写请求清掉; 超时与连不上记原因短退避, 结果计数在 quotaFill
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_1808b";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Opt = { outFirst?: boolean; timeout?: boolean };

function gateway(bots: number, opt: Opt) {
  const calls = { single: [] as string[], posts: 0 };
  const ws = {
    groups: [{ id: "g_root_idle", name: "未使用" }, { id: "g3", name: "空闲", parentId: "g_root_idle" }],
    bots: Array.from({ length: bots }, (_, i) => ({ id: `bot${i}`, name: `人${i}`, groupId: "g3", activeAccountId: `a${i}` })),
    accounts: Object.fromEntries(Array.from({ length: bots }, (_, i) => [`a${i}`, { id: `a${i}`, handle: `${i}@x.com`, platform: "hark" }])),
  };
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    if ((init?.method ?? "GET").toUpperCase() !== "GET") return (calls.posts++, Response.json({ ok: true, workspace: ws }));
    if (path === "/workspace") return Response.json({ ok: true, workspace: ws });
    if (path === "/quota") return Response.json({ ok: false }, { status: 504 });
    const m = /^\/accounts\/(a\d+)\/quota$/.exec(path);
    if (m) {
      calls.single.push(m[1]!);
      if (opt.timeout) throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
      // a0 额度用完: 人员池每次都想把它移出待命池 (一次写请求)
      return Response.json({ ok: true, accountId: m[1], quota: { dailyUsed: opt.outFirst && m[1] === "a0" ? 100 : 25, dailyLimit: 100 } });
    }
    return Response.json({ ok: true, runs: [] });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

async function pool(bots: number, opt: Opt) {
  resetKnownQuota();
  resetAccountQuotaCache();
  resetFill();
  const hubNet = gateway(bots, opt);
  const workerNet = gateway(bots, opt);
  const svc = new CloudAgentService(env, memSql(), "t_gateway", gwReplay(hubNet.fetch), "t_sent", "t_delivery", ISSUER);
  const added = await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  noteWholeQuota(ISSUER, added.id, false);
  const core = { l2a: { on: () => true, get: () => ({ of: () => svc }), aspects: () => [] }, ctx: { store: new CtxStore(memSql()) } } as never;
  const grant: CtxGrant = { id: "ctx_1808b", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const ctxOf = (req: Request) => ({ core, grant, url: new URL(req.url), params: [], req }) as never;
  const hub = { fetch: (req: Request) => (req.method === "POST" ? agentsFill(ctxOf(req)) : agentsRoute(ctxOf(req))) };
  const cache = new GwNextCache();
  const call = async (q = "quota=1", c = cache) => {
    const req = new Request(`https://aioa.example.com/api/v1/ctx/agents?${q}`, { headers: { Authorization: "Bearer x" } });
    const r = (await (await agentsViaWorker(hub, req, new URL(req.url), new Headers(req.headers), () => undefined, workerNet.fetch, c, new GwLateStore()))!.json()) as CtxAgents;
    await sleep(5);
    return r;
  };
  const unknown = (r: CtxAgents) => r.agents.filter((a) => a.quotaLeft === undefined).length;
  return { gw: added.id, hubNet, workerNet, call, unknown, cache };
}

test("#1808b 人员池里有回收移组的写请求时, Worker 代取的补读结果照样读进读数簿, 每次往后推一批", async () => {
  const t = await pool(80, { outFirst: true });
  const series: number[] = [];
  for (let i = 0; i < 6; i++) series.push(t.unknown(await t.call()));
  assert.ok(t.hubNet.calls.posts > 0, "确有回收写请求");
  assert.deepEqual(series, [80, 80 - FILL_MAX, 80 - 2 * FILL_MAX, 80 - 3 * FILL_MAX, 0, 0], "#1817 上是 80,56,56,56,56,56: 回收写请求清空作用域后交回的都丢了");
  assert.equal(t.hubNet.calls.single.length, 0, "Hub 不打网关");
});

test("#1808b 单账号全超时: 记原因短退避, 每次排新的一批, 退避过后再排; quotaFill 计数可见", async () => {
  const t = await pool(60, { timeout: true });
  await t.call();
  const r2 = await t.call();
  const r3 = await t.call();
  const batches = [t.workerNet.calls.single.slice(0, FILL_MAX), t.workerNet.calls.single.slice(FILL_MAX, 2 * FILL_MAX)];
  assert.equal(new Set(batches.flat()).size, 2 * FILL_MAX, "第二批与第一批不重复");
  assert.match(r3.agents.find((a) => a.accountId === batches[0]![0])?.quotaError ?? "", /超时/, "超时原因写进行里");
  const f = r3.quotaFill?.[0];
  assert.equal(f?.last?.tally.soft, FILL_MAX);
  assert.equal(f?.total.soft, 2 * FILL_MAX);
  assert.equal(r2.quotaFill?.[0]?.softFailing, FILL_MAX);
  assert.equal(r3.quotaFill?.[0]?.last?.reasons[Object.keys(r3.quotaFill![0]!.last!.reasons)[0]!], FILL_MAX, "失败原因计数");
  const id = batches[0]![0]!;
  assert.equal(quotaDueAt(ISSUER, t.gw, id, Date.now() + QUOTA_RETRY_MS - 1000), undefined);
  assert.equal(quotaDueAt(ISSUER, t.gw, id, Date.now() + QUOTA_RETRY_MS), 0, "10 分钟后再排");
});

