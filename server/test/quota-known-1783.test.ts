import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxAgents, CtxGatewayAgent, CtxGrant } from "@hx-aioa/protocol";
import { resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import { knownQuota, QUOTA_KNOWN_MS, rememberQuota, resetKnownQuota } from "../src/cloud-agent/quota-known";
import { CloudAgentService } from "../src/cloud-agent/service";
import { agents } from "../src/ctx/agents-route";
import { fillPick, PICK_FILL_MAX } from "../src/ctx/quota-fill";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1783 额度未知根治: 网关整份 /quota 取不到时, 用账号最近可信读数回填; pick 仍空就单查前几个空闲候选, 选人时拿到可信额度
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_1783";
const GROUPS = [{ id: "g_root_aioa", name: "AIOA使用中" }, { id: "g2", name: "待命", parentId: "g_root_aioa" }, { id: "g_root_idle", name: "未使用" }, { id: "g3", name: "空闲", parentId: "g_root_idle" }];
const meter = (used: number) => ({ dailyUsed: used, dailyLimit: 100 });

function gateway(bots: number) {
  const calls = { whole: 0, single: [] as string[] };
  const ws = {
    groups: GROUPS,
    bots: Array.from({ length: bots }, (_, i) => ({ id: `bot${i}`, name: `人${i}`, groupId: i === 0 ? "g2" : "g3", activeAccountId: `a${i}` })),
    accounts: Object.fromEntries(Array.from({ length: bots }, (_, i) => [`a${i}`, { id: `a${i}`, handle: `${i}@x.com`, platform: "hark" }])),
  };
  const fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    if (path === "/health") return Response.json({ ok: true });
    if (path === "/workspace") return Response.json({ ok: true, workspace: ws });
    // 整份额度: 网关慢, 代取超时后 Hub 重放成同样的错
    if (path === "/quota") return (calls.whole++, Response.json({ ok: false, error: { message: "超时" } }, { status: 504 }));
    const m = /^\/accounts\/(a\d+)\/quota$/.exec(path);
    if (m) return (calls.single.push(m[1]!), Response.json({ ok: true, accountId: m[1], quota: meter(30) }));
    return Response.json({ ok: false }, { status: 404 });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

async function setup(bots = 5) {
  resetKnownQuota();
  resetAccountQuotaCache();
  const gw = gateway(bots);
  const svc = new CloudAgentService(env, memSql(), "t_gateway", gw.fetch, "t_sent", "t_delivery", ISSUER);
  const added = await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const hub = { of: () => svc, ownerOf: () => ISSUER };
  const core = { l2a: { on: () => true, get: () => hub, aspects: () => [] }, ctx: { store: new CtxStore(memSql()) } } as never;
  const grant: CtxGrant = { id: "ctx_1783", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const list = async (q: string) => {
    const url = new URL(`https://aioa.example.com/api/v1/ctx/agents?${q}`);
    return (await (await agents({ core, grant, url, params: [], req: new Request(url) } as never)).json()) as CtxAgents;
  };
  return { gw: added.id, calls: gw.calls, list };
}

test("#1783 整份 /quota 取不到: pick 单查前几个空闲候选 (已接入在前), 读到就能选人, 读数记成最近可信额度", async () => {
  const t = await setup(5);
  const r = await t.list("pick=1");
  assert.equal(r.pick?.[0]?.agentId, "bot0", "已接入的 bot0 读到额度后排第一");
  assert.equal(r.pick?.[0]?.quotaLeft, 70);
  assert.deepEqual(t.calls.single, ["a0", "a1", "a2"], `只单查前 ${PICK_FILL_MAX} 个候选`);
  assert.equal(r.agents.find((a) => a.agentId === "bot4")?.quotaLeft, undefined, "没查的照旧未知");
  assert.equal(knownQuota(ISSUER, t.gw, "a1")?.accountId, "a1", "单查读数记下");
  const again = await t.list("quota=1");
  assert.deepEqual(again.agents.slice(0, 3).map((a) => [a.quotaLeft, a.quotaError]), [[70, undefined], [70, undefined], [70, undefined]], "不带 pick 也用最近读数回填, 不再标 还在取");
  assert.equal(again.agents[3]?.quotaLeft, undefined);
});

test("#1783 回填后已有可派的人: pick 不再单查网关", async () => {
  const t = await setup(3);
  rememberQuota(ISSUER, t.gw, [{ accountId: "a2", meters: [{ id: "d", label: "日", used: 10, limit: 100, unit: "count" }] }]);
  const r = await t.list("pick=1");
  assert.deepEqual([r.pick?.[0]?.agentId, t.calls.single], ["bot2", []]);
});

test("#1783 最近读数 6 小时后不再用; 出错或没有读数的不记", () => {
  resetKnownQuota();
  const q = { accountId: "a", meters: [{ id: "d", label: "日", used: 10, limit: 100, unit: "count" as const }] };
  rememberQuota("u", "g", [q, { accountId: "b", meters: [], error: "坏了" }, { accountId: "c", meters: [] }], 1000);
  assert.deepEqual([knownQuota("u", "g", "a", 1000 + QUOTA_KNOWN_MS - 1)?.accountId, knownQuota("u", "g", "b", 1000), knownQuota("u", "g", "c", 1000)], ["a", undefined, undefined]);
  assert.equal(knownQuota("u", "g", "a", 1000 + QUOTA_KNOWN_MS), undefined);
  assert.equal(knownQuota("u2", "g", "a", 1000), undefined, "按颁发人分开");
});

test("#1783 单查到点没回: 照旧未知, 晚到的不改行; 读数剩 0 标额度用完", async () => {
  const row = (i: number): CtxGatewayAgent => ({ gateway: "g", gatewayName: "VPS", agentId: `b${i}`, name: `b${i}`, accountId: `a${i}`, busy: false });
  const rows = [row(0), row(1)];
  const out = await fillPick("u", rows, async (a) => (a.accountId === "a0" ? { accountId: "a0", meters: [{ id: "d", label: "日", used: 100, limit: 100, unit: "count" }] } : new Promise((r) => setTimeout(() => r({ accountId: "a1", meters: [{ id: "d", label: "日", used: 1, limit: 100, unit: "count" }] }), 80))), (a, q) => void (a.quotaLeft = q ? 100 - (q.meters[0]?.used ?? 0) : undefined), 20);
  assert.deepEqual(out.map((a) => [a.quotaLeft, a.quotaOut]), [[0, true], [undefined, undefined]]);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(rows[1]!.quotaLeft, undefined, "晚到的不再改");
});
