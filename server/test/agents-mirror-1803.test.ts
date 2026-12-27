import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_QUOTA_OUT_LEAF, composeAgents, normalizeQuotaReport, type AgentsAsk, type AgentsRead, type AgentsSrc, type CtxAgents, type CtxGrant } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { noteWholeQuota, quotaFailText, rememberQuota, resetKnownQuota } from "../src/cloud-agent/quota-known";
import { applyRelayReads, resetFill } from "../src/ctx/quota-fill";
import { agents } from "../src/ctx/agents-route";
import { agentsMirrorOf } from "../src/ctx/agents-mirror-of";
import { markQuotaOut } from "../src/ctx/quota-out";
import { resetQuotaReadings } from "../src/ctx/quota-watch";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1803: 读副本合成人员池 (镜像 + 网关原样回包, 协议同一份拼行代码) 与主 DO 的 GET /ctx/agents 逐字一致; 主 DO 这次会动状态的给回落
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_in";
const ROOM = "1";
const HOUR = 3_600_000;

function gateway() {
  const ws = {
    groups: [
      { id: "aioa", name: "AIOA使用中" },
      { id: "busy", name: "其他" },
      { id: "idle", name: "未使用" },
      { id: "g1", name: "待命", parentId: "aioa" },
      { id: "g2", name: "满额度", parentId: "idle" },
    ],
    bots: [
      { id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1", activityBusy: true, activityText: "正在搜索" } as Record<string, unknown>,
      { id: "bot2", name: "写手", groupId: "g2", activeAccountId: "a2" },
      { id: "bot3", name: "测试", groupId: "g1", activeAccountId: "a3" },
      { id: "bot4", name: "运维", groupId: "g2", activeAccountId: "a4" },
    ],
    accounts: { a1: { id: "a1", handle: "one@x.com", platform: "hark" }, a2: { id: "a2", handle: "two@x.com", platform: "hark" }, a3: { id: "a3", handle: "three@x.com" }, a4: { id: "a4", handle: "four@x.com", platform: "codex" } } as Record<string, unknown>,
  };
  const used: Record<string, number> = { a1: 40, a2: 10, a3: 95, a4: 20 };
  const quota = () => ({ ok: true, quotas: Object.entries(used).map(([accountId, dailyUsed]) => ({ accountId, quota: { dailyUsed: dailyUsed * 100_000, dailyLimit: 10_000_000 } })) });
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const k = `${init?.method ?? "GET"} ${path}`;
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "GET /quota") return Response.json(quota());
    if (k === "POST /workspace/metadata") return Response.json({ ok: true });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  }) as typeof globalThis.fetch;
  return { ws, used, quota, fetch };
}

async function setup() {
  resetKnownQuota(), resetQuotaReadings(), resetFill();
  const gw = gateway();
  const sql = memSql();
  const svc = new CloudAgentService(env, sql, "t_gateway", gw.fetch, "t_sent", "t_delivery", ISSUER);
  const id = (await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1)).id;
  const hub = { of: () => svc, ownerOf: () => ISSUER };
  const store = new CtxStore(memSql());
  const lines: string[] = [];
  const core = { l2a: { on: () => true, get: () => hub, aspects: () => [] }, ctx: { store }, store: { bySeq: () => null, byDedupePrefix: async () => [] }, pipeline: { fromInput: async (x: { text?: string }) => void lines.push(String(x.text)) } } as never;
  const grant: CtxGrant = { id: "ctx_pm", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: ROOM }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const bridge = async (name: string, agentId: string, accountId: string) => {
    const r = await store.issue(ISSUER, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: ROOM }, perms: ["read"], mention: { mode: "all" }, ttlMs: 24 * HOUR });
    store.update({ ...store.grant(r.grant.id)!, target: { gateway: id, agentId, accountId } });
    store.join(store.grant(r.grant.id)!);
    return store.grant(r.grant.id)!;
  };
  const do_ = async (q: string) => (await (await agents({ core, grant, url: new URL(`https://aioa.example.com/api/v1/ctx/agents${q}`), params: [], req: new Request("https://aioa.example.com") } as never)).json()) as CtxAgents;
  // 读副本那一侧: 镜像 + hxoad 原样取的网关回包
  type Q = { quota: boolean; pick?: boolean; group?: string; full?: boolean; platform?: string };
  const srcOf = async (now = Date.now()): Promise<AgentsSrc> => {
    const f = await agentsMirrorOf(core, grant, now);
    assert.ok(f.mirror && f.gw?.length, "有 dispatch 才有镜像与直连");
    assert.equal(f.gw![0]!.base, "https://gw.example.com/api/v1");
    return { mirror: f.mirror!, gw: { [id]: { ws: await (await gw.fetch("https://gw.example.com/api/v1/workspace")).json() } } };
  };
  const replica = async (q: Q, now = Date.now()) => composeAgents(await srcOf(now), q, now);
  // 读副本补读: 照网关单账号接口原样回 (hxoad 记着, 之后交回主 DO)
  const readsOf = (ask: AgentsAsk, at = Date.now()): AgentsRead[] => ask.reads.map((r) => ({ ...r, q: { accountId: r.accountId, quota: { dailyUsed: gw.used[r.accountId]! * 100_000, dailyLimit: 10_000_000 } }, at }));
  // 读数簿先有读数, 整份 /quota 在熔断里 (线上常态, 主 DO 不取整份)
  const seed = (ids = Object.keys(gw.used)) => {
    rememberQuota(ISSUER, id, normalizeQuotaReport(gw.quota()).accounts.filter((a) => ids.includes(a.accountId)));
    noteWholeQuota(ISSUER, id, false);
  };
  return { gw, id, store, core, grant, bridge, do_, replica, srcOf, readsOf, seed };
}

// 读数用完没给恢复时刻时按读的那一刻加保留期, 两边各按自己读的时刻算, 差几毫秒
const norm = (x: CtxAgents, at?: number) => JSON.parse(JSON.stringify(x, (k, v) => (k === "quotaResetAt" && at !== undefined && Math.abs(v - at) < 1000 ? at : v)));
const same = (a: CtxAgents, b: CtxAgents) => {
  const at = a.agents.find((x) => x.quotaResetAt)?.quotaResetAt;
  assert.deepEqual(norm(b, at), norm(a, at));
};
const reply = (r: Awaited<ReturnType<typeof composeAgents>>, what: string): CtxAgents => {
  assert.ok("reply" in r, `${what} 应由副本答: ${JSON.stringify(r)}`);
  return r.reply;
};

test("#1803 读数簿齐, 整份在熔断里: 不带额度, 带额度, 分组, 平台, 只要满额, pick 读副本合成与主 DO 逐字一致", async () => {
  const t = await setup();
  t.seed();
  const cases: Array<[string, { quota: boolean; pick?: boolean; group?: string; full?: boolean; platform?: string }]> = [
    ["", { quota: false }],
    ["?quota=1", { quota: true }],
    ["?pick=1", { quota: true, pick: true }],
    ["?quota=1&group=AIOA使用中", { quota: true, group: "AIOA使用中" }],
    ["?quota=1&platform=hark", { quota: true, platform: "hark" }],
    ["?quota=1&full=1", { quota: true, full: true }],
  ];
  for (const [q, v] of cases) same(await t.do_(q), reply(await t.replica(v), q));
});

test("#1803 桥接在跑与报到, 额度记号, 拒接并进行里, 仍逐字一致", async () => {
  const t = await setup();
  t.seed();
  const b2 = await t.bridge("写手-甲", "bot2", "a2");
  t.store.bridge({ gid: b2.id, seq: 9, room: ROOM, gateway: t.id, mid: "m9", state: "forwarded", reason: "", at: Date.now() - 1000, done: 0 });
  await t.bridge("测试-乙", "bot3", "a3");
  markQuotaOut(ISSUER, t.id, "bot1", Date.now() + HOUR);
  for (const [q, v] of [["?quota=1", { quota: true }], ["?pick=1", { quota: true, pick: true }], ["", { quota: false }]] as const) {
    const r = reply(await t.replica(v), q);
    same(await t.do_(q), r);
    assert.equal(r.agents.find((a) => a.agentId === "bot2")?.busySource, "run", "等回调的桥接发送算在跑");
    assert.equal(r.agents.find((a) => a.agentId === "bot1")?.quotaOut, true, "忙的照标不移");
  }
});

test("#1803 该补读的由副本照 Worker 取法读, 交回主 DO 后两边逐字一致; 网关回错记失败, 超时短退避", async () => {
  const t = await setup();
  t.seed(["a1", "a2", "a4"]);
  const first = await t.replica({ quota: true });
  assert.ok("ask" in first && first.ask.stage === "fill", JSON.stringify(first));
  assert.deepEqual(first.ask.reads, [{ gateway: t.id, accountId: "a3" }], "只补读簿里没有的 a3");
  const src = await t.srcOf();
  src.reads = t.readsOf(first.ask);
  const r = reply(composeAgents(src, { quota: true }, Date.now(), new Set(["fill"])), "补读后");
  assert.equal(r.agents.find((a) => a.accountId === "a3")?.quotaLeft, 5);
  applyRelayReads(ISSUER, src.reads);
  same(await t.do_("?quota=1"), reply(await t.replica({ quota: true }), "交回后"));
  // 网关回错: 记失败退避, 行上写原因; 超时: 不记失败, 10 分钟内不再排
  resetKnownQuota(), t.seed(["a1", "a2"]);
  const ask = await t.replica({ quota: true });
  assert.ok("ask" in ask, JSON.stringify(ask));
  const at = Date.now();
  applyRelayReads(ISSUER, [{ gateway: t.id, accountId: "a3", error: "额度接口 403", at }, { gateway: t.id, accountId: "a4", error: "云端 GET /accounts/a4/quota 30 秒没回 (超时), 网关可能已经收下", soft: true, at }]);
  assert.equal(quotaFailText(ISSUER, t.id, "a3"), "额度接口 403");
  assert.equal(quotaFailText(ISSUER, t.id, "a4", at + 11 * 60_000), undefined, "超时短退避 10 分钟");
  const after = reply(await t.replica({ quota: true }), "失败与超时后不再排");
  same(await t.do_("?quota=1"), after);
  assert.equal(after.agents.find((a) => a.accountId === "a3")?.quotaError, "额度接口 403");
});

test("#1803 主 DO 这次会做副本做不了的: 整份没熔断要取整份, 要移出待命池, 选人要单查, 有非 core 切面", async () => {
  const t = await setup();
  rememberQuota(ISSUER, t.id, normalizeQuotaReport(t.gw.quota()).accounts);
  assert.deepEqual(await t.replica({ quota: true }), { fallback: "whole" }, "整份 /quota 没在熔断里且主 DO 没有整份缓存: 主 DO 会取整份");
  assert.ok("reply" in (await t.replica({ quota: false })), "不带额度不取整份, 副本照答");
  t.gw.used.a4 = 100;
  t.seed();
  assert.deepEqual(await t.replica({ quota: true }), { fallback: "recycle" }, "a4 读数用完且空闲在未使用下: 主 DO 会移组");
  t.gw.used.a4 = 99;
  for (const k of Object.keys(t.gw.used)) t.gw.used[k] = 99;
  t.seed();
  t.gw.ws.bots.push({ id: "bot5", name: "新人", groupId: "g2", activeAccountId: "a5" });
  t.gw.ws.accounts.a5 = { id: "a5", handle: "five@x.com" };
  const fill = await t.replica({ quota: true, pick: true });
  assert.ok("ask" in fill && fill.ask.stage === "fill", `a5 没读数先补读: ${JSON.stringify(fill)}`);
  const pick = composeAgents(await t.srcOf(), { quota: true, pick: true }, Date.now(), new Set(["fill"]));
  assert.ok("ask" in pick && pick.ask.stage === "pick" && pick.ask.reads[0]?.accountId === "a5", `补读没等到, 没有可派且有额度未知的空闲候选: 再单查 ${JSON.stringify(pick)}`);
  const aop = { ...(t.core as { l2a: object }).l2a, aspects: (p: string) => (p === "ctx.dispatch.agents" ? [{ plugin: "x", run: (x: never, n: (y: never) => unknown) => n(x) }] : []) };
  Object.assign(t.core as object, { l2a: aop });
  const f = await agentsMirrorOf(t.core, t.grant);
  assert.equal(f.mirror?.core, false);
});

test("#1803 没有 dispatch 不给镜像; 额度用完分组里的照标但不交回", async () => {
  const t = await setup();
  assert.equal((await agentsMirrorOf(t.core, { ...t.grant, perms: ["read"] })).mirror, null);
  t.gw.ws.groups.push({ id: "out", name: CTX_QUOTA_OUT_LEAF, parentId: "g2" });
  (t.gw.ws.bots[3] as Record<string, unknown>).groupId = "out";
  t.gw.used.a4 = 100;
  t.seed();
  same(await t.do_("?quota=1"), reply(await t.replica({ quota: true }), "额度用完分组里"));
});

test("#1950 整份没熔断: 主 DO 整份缓存 30 秒内读副本照它合成, 与主 DO 逐字一致; 过了时限回落 whole", async () => {
  const t = await setup();
  // 主 DO 取一次整份 (缓存进 slot, 读数记进读数簿); a3 网关回错, 只在整份缓存里
  t.gw.used.a3 = Number.NaN;
  const quota = t.gw.quota;
  Object.assign(t.gw, { quota: () => ({ ok: true, quotas: [...quota().quotas.filter((x) => x.accountId !== "a3"), { accountId: "a3", error: "上游 503" }] }) });
  const first = await t.do_("?quota=1");
  const now = Date.now();
  const src = await t.srcOf(now);
  const w = src.mirror.books[0]!.whole;
  assert.ok(w && w.same.length === 3 && w.extra.length === 1 && w.extra[0]![0] === "a3", `镜像带整份缓存: ${JSON.stringify(w)}`);
  for (const [q, v] of [["?quota=1", { quota: true }], ["?pick=1", { quota: true, pick: true }], ["?quota=1&full=1", { quota: true, full: true }], ["?quota=1&platform=hark", { quota: true, platform: "hark" }]] as const) {
    same(await t.do_(q), reply(composeAgents(await t.srcOf(), v, Date.now()), `缓存内 ${q}`));
  }
  assert.equal(reply(composeAgents(src, { quota: true }, now), "缓存内").agents.find((a) => a.accountId === "a3")?.quotaError, first.agents.find((a) => a.accountId === "a3")?.quotaError, "出错账号的原因照整份缓存");
  // 副本补读到更新的读数也不盖整份缓存里的 (主 DO 回填先用整份)
  src.reads = [{ gateway: t.id, accountId: "a1", q: { accountId: "a1", quota: { dailyUsed: 0, dailyLimit: 10_000_000 } }, at: now + 1 }];
  assert.equal(reply(composeAgents(src, { quota: true }, now, new Set(["fill"])), "并补读").agents.find((a) => a.accountId === "a1")?.quotaLeft, 60);
  assert.deepEqual(composeAgents(await t.srcOf(now), { quota: true }, now + 30_000), { fallback: "whole" }, "过了 30 秒: 主 DO 这次会取整份并判越线");
  assert.ok("reply" in composeAgents(await t.srcOf(now), { quota: false }, now + 30_000), "不带额度照答");
});
