import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxAgents, CtxGrant } from "@hx-aioa/protocol";
import { resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import { bindQuotaBook, knownQuota, noteWholeQuota, QUOTA_FAIL_MS, QUOTA_FLUSH_MS, QUOTA_KNOWN_MS, QUOTA_WHOLE_OFF_MS, quotaDueAt, rememberQuota, resetKnownQuota, wholeQuotaOff } from "../src/cloud-agent/quota-known";
import { CloudAgentService } from "../src/cloud-agent/service";
import { agents, agentsFill, agentsRoute, agentsViaWorker, GwLateStore, HEADER_GW_PLAN } from "../src/ctx/agents-route";
import { GwNextCache } from "../src/ctx/agents-next";
import { gwReplay } from "../src/cloud-agent/gw-prefetch";
import { QUOTA_WHOLE_OFF } from "../src/ctx/dispatch";
import { QUOTA_FILLING, resetFill } from "../src/ctx/quota-fill";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1808 额度未知根治: 读数簿落 Hub SQLite (回收后接上, 10 分钟最多写一行); 整份 /quota 失败即熔断; 带额度的调用顺带逐个补读
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_1808";
const q = (used: number) => ({ accountId: "", meters: [{ id: "d", label: "日", used, limit: 100, unit: "count" as const }] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function counting() {
  const sql = memSql();
  let writes = 0;
  const exec = sql.exec.bind(sql);
  (sql as { exec: unknown }).exec = (query: string, ...b: unknown[]) => (/^\s*insert into ctx_quota_book/i.test(query) && writes++, exec(query, ...b));
  return { sql, writes: () => writes };
}

test("#1808 读数簿: Hub 回收后从 SQLite 读回; 10 分钟内多次读数只写一行; 6 小时外的不读回", () => {
  const c = counting();
  bindQuotaBook(c.sql);
  const t0 = 1_000_000;
  rememberQuota("u", "g", [{ ...q(10), accountId: "a" }], t0);
  rememberQuota("u", "g", [{ ...q(20), accountId: "b" }], t0 + 60_000);
  rememberQuota("u", "g", [{ ...q(30), accountId: "c" }], t0 + QUOTA_FLUSH_MS - 1);
  assert.equal(c.writes(), 1, "第一份立即写, 10 分钟内的不再写");
  rememberQuota("u", "g", [{ ...q(40), accountId: "c" }], t0 + QUOTA_FLUSH_MS);
  assert.equal(c.writes(), 2);
  resetKnownQuota();
  assert.deepEqual(["a", "b", "c"].map((id) => knownQuota("u", "g", id, t0 + QUOTA_FLUSH_MS)?.meters[0]?.used), [10, 20, 40], "回收后读回");
  resetKnownQuota();
  assert.equal(knownQuota("u", "g", "a", t0 + QUOTA_KNOWN_MS), undefined, "过期的不读回");
  assert.equal(knownQuota("u", "g", "c", t0 + QUOTA_KNOWN_MS)?.meters[0]?.used, 40, "还在 6 小时内的照样读回");
});

test("#1808 熔断与补读时刻: 整份失败 30 分钟内熔断, 成功解除; 读数超 3 小时该补, 失败 2 小时内不补", () => {
  resetKnownQuota();
  noteWholeQuota("u", "g", false, 0);
  assert.deepEqual([wholeQuotaOff("u", "g", QUOTA_WHOLE_OFF_MS - 1), wholeQuotaOff("u", "g", QUOTA_WHOLE_OFF_MS)], [true, false]);
  noteWholeQuota("u", "g", false, 0);
  noteWholeQuota("u", "g", true, 1);
  assert.equal(wholeQuotaOff("u", "g", 2), false);
  rememberQuota("u", "g", [{ ...q(1), accountId: "a" }], 0);
  assert.deepEqual([quotaDueAt("u", "g", "a", 1), quotaDueAt("u", "g", "a", 3 * 3_600_000), quotaDueAt("u", "g", "x", 1)], [undefined, 0, 0]);
});

function gateway(bots: number) {
  const calls = { whole: 0, single: [] as string[] };
  const ws = {
    groups: [{ id: "g_root_idle", name: "未使用" }, { id: "g3", name: "空闲", parentId: "g_root_idle" }],
    bots: Array.from({ length: bots }, (_, i) => ({ id: `bot${i}`, name: `人${i}`, groupId: "g3", activeAccountId: `a${i}` })),
    accounts: Object.fromEntries(Array.from({ length: bots }, (_, i) => [`a${i}`, { id: `a${i}`, handle: `${i}@x.com`, platform: i === 0 ? "meta-muse" : "hark" }])),
  };
  const fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    if (path === "/health") return Response.json({ ok: true });
    if (path === "/workspace") return Response.json({ ok: true, workspace: ws });
    if (path === "/quota") return (calls.whole++, Response.json({ ok: false, error: { message: "超时" } }, { status: 504 }));
    const m = /^\/accounts\/(a\d+)\/quota$/.exec(path);
    if (m) {
      calls.single.push(m[1]!);
      // a0 是 Muse 账号: 网关说要先开网页端
      if (m[1] === "a0") return Response.json({ ok: false, error: { code: "quota_requires_web_ui", message: "Muse 额度查询需要先打开 Web UI" } }, { status: 503 });
      return Response.json({ ok: true, accountId: m[1], quota: { dailyUsed: 25, dailyLimit: 100 } });
    }
    return Response.json({ ok: false }, { status: 404 });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

async function setup(bots: number) {
  resetKnownQuota();
  resetAccountQuotaCache();
  resetFill();
  const gw = gateway(bots);
  const svc = new CloudAgentService(env, memSql(), "t_gateway", gw.fetch, "t_sent", "t_delivery", ISSUER);
  const added = await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const hub = { of: () => svc, ownerOf: () => ISSUER };
  const core = { l2a: { on: () => true, get: () => hub, aspects: () => [] }, ctx: { store: new CtxStore(memSql()) } } as never;
  const grant: CtxGrant = { id: "ctx_1808", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const req = (q: string, plan = false) => {
    const url = new URL(`https://aioa.example.com/api/v1/ctx/agents?${q}`);
    return { core, grant, url, params: [], req: new Request(url, plan ? { headers: { [HEADER_GW_PLAN]: "1" } } : {}) } as never;
  };
  const list = async (q: string) => (await (await agents(req(q))).json()) as CtxAgents;
  const plan = async (q: string) => (await (await agentsRoute(req(q, true))).json()) as { fetch?: { url: string }[] };
  return { gw: added.id, calls: gw.calls, list, plan };
}

test("#1808 不带 pick 的 quota=1 也顺带补读: 第一次写 还在补读, 第二次有读数; 读失败的写原因且 2 小时内不重读; 熔断后 Worker 清单不带 /quota", async () => {
  const t = await setup(4);
  assert.ok((await t.plan("quota=1")).fetch?.some((f) => f.url.endsWith("/quota")), "没熔断时 Worker 清单带整份");
  const first = await t.list("quota=1");
  assert.deepEqual(first.agents.map((a) => a.quotaError), Array(4).fill(QUOTA_FILLING));
  assert.ok(first.errors?.some((e) => e.error.includes("额度取不到")));
  await sleep(30);
  const second = await t.list("quota=1");
  assert.deepEqual(second.agents.map((a) => a.quotaLeft), [undefined, 75, 75, 75]);
  assert.match(second.agents[0]?.quotaError ?? "", /503/, "补读失败的原因写进行里");
  assert.ok(second.errors?.some((e) => e.error === QUOTA_WHOLE_OFF), "熔断期间网关级说明");
  await sleep(30);
  await t.list("quota=1");
  assert.deepEqual([t.calls.whole, t.calls.single.sort()], [1, ["a0", "a1", "a2", "a3"]], "整份只打一次; 失败的与读数还新的都不再读");
  assert.equal(quotaDueAt(ISSUER, t.gw, "a0", Date.now() + QUOTA_FAIL_MS), 0, "退避过后再补");
  assert.ok(!(await t.plan("quota=1")).fetch?.some((f) => f.url.endsWith("/quota")), "熔断里 Worker 清单不带整份");
});

test("#1808 经 Worker: 第一次排下补读清单, 第二次 Worker 代取单账号额度, Hub 重放读进读数簿, 自己一次网关都不打", async () => {
  resetKnownQuota();
  resetAccountQuotaCache();
  resetFill();
  const hubNet = gateway(3);
  const workerNet = gateway(3);
  const svc = new CloudAgentService(env, memSql(), "t_gateway", gwReplay(hubNet.fetch), "t_sent", "t_delivery", ISSUER);
  await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const hubBefore = hubNet.calls.single.length + hubNet.calls.whole;
  const core = { l2a: { on: () => true, get: () => ({ of: () => svc }), aspects: () => [] }, ctx: { store: new CtxStore(memSql()) } } as never;
  const grant: CtxGrant = { id: "ctx_1808w", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const ctxOf = (req: Request) => ({ core, grant, url: new URL(req.url), params: [], req }) as never;
  const hub = { fetch: (req: Request) => (req.method === "POST" ? agentsFill(ctxOf(req)) : agentsRoute(ctxOf(req))) };
  const cache = new GwNextCache();
  const late = new GwLateStore();
  const via = async () => {
    const req = new Request("https://aioa.example.com/api/v1/ctx/agents?quota=1", { headers: { Authorization: "Bearer x" } });
    return (await (await agentsViaWorker(hub, req, new URL(req.url), new Headers(req.headers), () => undefined, workerNet.fetch, cache, late))!.json()) as CtxAgents;
  };
  const first = await via();
  assert.deepEqual(first.agents.map((a) => a.quotaLeft), [undefined, undefined, undefined]);
  const second = await via();
  assert.deepEqual(second.agents.map((a) => a.quotaLeft), [undefined, 75, 75], "第二次带上读数 (a0 是 Muse, 读不出)");
  assert.deepEqual(workerNet.calls.single.sort(), ["a0", "a1", "a2"], "单账号额度都由 Worker 取");
  assert.equal(hubNet.calls.single.length + hubNet.calls.whole, hubBefore, "Hub 不打网关 (#1569)");
  await via();
  assert.equal(workerNet.calls.single.length, 3, "读到的与失败退避的都不再排");
});

test("#1808 补读轮转: 排过的 10 分钟内不再排, 超时的不堵在队首, 下一次排后面的", async () => {
  const { fillQuota, fillPlan } = await import("../src/ctx/quota-fill");
  const { QUOTA_RETRY_MS } = await import("../src/cloud-agent/quota-known");
  resetKnownQuota();
  resetFill();
  const rows = Array.from({ length: 30 }, (_, i) => ({ gateway: "g", gatewayName: "VPS", agentId: `b${i}`, name: `人${i}`, accountId: `a${i}`, busy: false }));
  const never = () => new Promise<undefined>(() => undefined);
  await fillQuota("u", rows, never, new Set());
  const first = fillPlan("u", "g");
  assert.equal(first.length, 24);
  // 这 24 个全超时 (Worker 没交回): 下一次排剩下的 6 个, 不再是同一批
  await fillQuota("u", rows, never, new Set());
  assert.deepEqual(fillPlan("u", "g"), rows.slice(24).map((r) => r.accountId));
  await fillQuota("u", rows, never, new Set());
  assert.deepEqual(fillPlan("u", "g"), [], "都排过且都还在 10 分钟内: 清单清空, 不反复取同一批");
  assert.equal(quotaDueAt("u", "g", "a0", Date.now() + QUOTA_RETRY_MS), 0, "10 分钟后再排");
});

test("#1808 经 Worker: 单账号额度 8 秒没回, Worker 后台取完一批送回, 不等下一次调用就进读数簿; 整份不被标晚到", { timeout: 30_000 }, async () => {
  resetKnownQuota();
  resetAccountQuotaCache();
  resetFill();
  const hubNet = gateway(3);
  const slow = gateway(3);
  const workerNet = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (/\/accounts\/a\d+\/quota$/.test(new URL(String(input)).pathname)) await sleep(9_000);
    return slow.fetch(input, init);
  }) as typeof globalThis.fetch;
  const svc = new CloudAgentService(env, memSql(), "t_gateway", gwReplay(hubNet.fetch), "t_sent", "t_delivery", ISSUER);
  const added = await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const core = { l2a: { on: () => true, get: () => ({ of: () => svc }), aspects: () => [] }, ctx: { store: new CtxStore(memSql()) } } as never;
  const grant: CtxGrant = { id: "ctx_1808l", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const ctxOf = (req: Request) => ({ core, grant, url: new URL(req.url), params: [], req }) as never;
  const hub = { fetch: (req: Request) => (req.method === "POST" ? agentsFill(ctxOf(req)) : agentsRoute(ctxOf(req))) };
  const cache = new GwNextCache();
  const pending: Promise<unknown>[] = [];
  const via = async () => {
    const req = new Request("https://aioa.example.com/api/v1/ctx/agents?quota=1", { headers: { Authorization: "Bearer y" } });
    return (await (await agentsViaWorker(hub, req, new URL(req.url), new Headers(req.headers), (p) => void pending.push(p), workerNet, cache, new GwLateStore()))!.json()) as CtxAgents;
  };
  await via();
  const t0 = Date.now();
  const second = await via();
  assert.ok(Date.now() - t0 < 8_900, "列表只等 8 秒");
  assert.deepEqual(second.agents.map((a) => a.quotaLeft), [undefined, undefined, undefined]);
  await Promise.all(pending);
  await sleep(30);
  assert.deepEqual(["a1", "a2"].map((id) => knownQuota(ISSUER, added.id, id)?.meters.length ? 75 : undefined), [75, 75], "晚到的读数已进读数簿");
  assert.equal(hubNet.calls.single.length, 0, "Hub 不打网关");
});

test("#1808 pick 单查轮转: 上回单查超时的 3 个, 下回让给没查过的", async () => {
  const { pickFill } = await import("../src/ctx/quota-fill");
  resetKnownQuota();
  resetFill();
  const rows = Array.from({ length: 6 }, (_, i) => ({ gateway: "g", gatewayName: "VPS", agentId: `b${i}`, name: `人${i}`, accountId: `a${i}`, busy: false }));
  const asked: string[] = [];
  const never = (a: { accountId: string }) => (asked.push(a.accountId), new Promise<undefined>(() => undefined));
  await pickFill("u", rows, never, 5);
  await pickFill("u", rows, never, 5);
  assert.deepEqual(asked, ["a0", "a1", "a2", "a3", "a4", "a5"]);
});
