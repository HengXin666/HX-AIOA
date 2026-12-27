import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxAgents, CtxGatewayAgent, CtxGrant } from "@hx-aioa/protocol";
import { resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import { knownQuota, QUOTA_KNOWN_MS, rememberQuota, resetKnownQuota } from "../src/cloud-agent/quota-known";
import { CloudAgentService } from "../src/cloud-agent/service";
import { agents } from "../src/ctx/agents-route";
import { FILL_MAX, fillIdle, fillQuota, PICK_FILL_MAX, resetFill } from "../src/ctx/quota-fill";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1783 额度未知根治: 网关整份 /quota 取不到时, 用账号最近可信读数回填; pick 仍空就单查前几个空闲候选, 选人时拿到可信额度
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_1783";
const GROUPS = [{ id: "g_root_aioa", name: "AIOA使用中" }, { id: "g2", name: "待命", parentId: "g_root_aioa" }, { id: "g_root_idle", name: "未使用" }, { id: "g3", name: "空闲", parentId: "g_root_idle" }];
// #1929: 可派要按量剩余够 1M, 每天 8M; used 是百分比
const meter = (used: number) => ({ dailyUsed: used * 80_000, dailyLimit: 8_000_000 });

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
  resetFill();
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

test("#1783/#1808 整份 /quota 取不到: pick 无人可派时单查前几个 (已接入在前) 选出人; 其余在 Hub 后台补读进读数簿; 整份熔断不再打", async () => {
  const t = await setup(5);
  const r = await t.list("pick=1");
  assert.equal(r.pick?.[0]?.agentId, "bot0", "已接入的 bot0 读到额度后排第一");
  assert.equal(r.pick?.[0]?.quotaLeft, 70);
  assert.ok(["a0", "a1", "a2"].every((a) => t.calls.single.includes(a)), `pick 单查前 ${PICK_FILL_MAX} 个`);
  assert.equal(knownQuota(ISSUER, t.gw, "a1")?.accountId, "a1", "读数记下");
  await fillIdle();
  const again = await t.list("quota=1");
  assert.deepEqual(again.agents.map((a) => [a.quotaLeft, a.quotaError]), Array(5).fill([70, undefined]), "不带 pick 也从读数簿回填, 没经 Worker 时 Hub 后台补完");
  assert.equal(t.calls.whole, 1, "整份失败一次就熔断, 第二次不再打 /quota");
  assert.equal(new Set(t.calls.single).size, t.calls.single.length, "每个账号只读一次");
});

test("#1783 回填后已有可派的人: pick 不单查; 后台补没读数的, 新读数不重读", async () => {
  const t = await setup(3);
  rememberQuota(ISSUER, t.gw, [{ accountId: "a2", meters: [{ id: "d", label: "日", used: 800_000, limit: 8_000_000, unit: "token" }] }]);
  const r = await t.list("pick=1");
  assert.equal(r.pick?.[0]?.agentId, "bot2");
  assert.equal(r.agents.find((a) => a.agentId === "bot0")?.quotaLeft, undefined, "没等补读, 这次照旧未知");
  await fillIdle();
  assert.deepEqual(t.calls.single.sort(), ["a0", "a1"], "a2 读数还新不重读");
});

test("#1783 最近读数 6 小时后不再用; 出错或没有读数的不记", () => {
  resetKnownQuota();
  const q = { accountId: "a", meters: [{ id: "d", label: "日", used: 10, limit: 100, unit: "count" as const }] };
  rememberQuota("u", "g", [q, { accountId: "b", meters: [], error: "坏了" }, { accountId: "c", meters: [] }], 1000);
  assert.deepEqual([knownQuota("u", "g", "a", 1000 + QUOTA_KNOWN_MS - 1)?.accountId, knownQuota("u", "g", "b", 1000), knownQuota("u", "g", "c", 1000)], ["a", undefined, undefined]);
  assert.equal(knownQuota("u", "g", "a", 1000 + QUOTA_KNOWN_MS), undefined);
  assert.equal(knownQuota("u2", "g", "a", 1000), undefined, "按颁发人分开");
});

test("#1808 逐个补读: 没经 Worker 时一批最多 FILL_MAX 个, 已接入在前; 同一网关上一批没完不开下一批; 经 Worker 时只读代取到的, 其余排下一次", async () => {
  resetKnownQuota();
  resetFill();
  const row = (i: number): CtxGatewayAgent => ({ gateway: "g", gatewayName: "VPS", agentId: `b${i}`, name: `b${i}`, accountId: `a${i}`, busy: false, ...(i === 40 ? { attached: true } : {}) });
  const rows = Array.from({ length: 41 }, (_, i) => row(i));
  const read: string[] = [];
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const ok = (id: string) => ({ accountId: id, meters: [{ id: "d", label: "日", used: 1, limit: 100, unit: "count" as const }] });
  await fillQuota("u", rows, async (a) => (read.push(a.accountId), await gate, ok(a.accountId)), null);
  await fillQuota("u", rows, async () => assert.fail("上一批没完不开下一批"), null);
  release();
  await fillIdle();
  assert.equal(read.length, FILL_MAX);
  assert.equal(read[0], "a40", "已接入的先读");
  assert.equal(knownQuota("u", "g", "a40")?.accountId, "a40");
  const { fillPlan } = await import("../src/ctx/quota-fill");
  const viaWorker: string[] = [];
  const hit = (id: string) => ({ url: `https://gw/api/v1/accounts/${id}/quota`, status: 200, text: "{}", gw: "g", accountId: id });
  await fillQuota("u", rows, async (a) => (viaWorker.push(a.accountId), ok(a.accountId)), [hit("a30"), hit("a39")]);
  assert.deepEqual(viaWorker.sort(), ["a30", "a39"], "经 Worker 只读代取到的, Hub 不出网");
  assert.equal(fillPlan("u", "g").length, 41 - FILL_MAX - 2 > FILL_MAX ? FILL_MAX : 41 - FILL_MAX - 2, "其余排进下一次代取");
  assert.ok(!fillPlan("u", "g").includes("a30"));
});
