import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_QUOTA_OUT_LEAF, composeAgents, type AgentsSrc, type CtxAgents, type CtxGrant } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { resetKnownQuota } from "../src/cloud-agent/quota-known";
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
  resetKnownQuota(), resetQuotaReadings();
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
  const replica = async (q: { quota: boolean; pick?: boolean; group?: string; full?: boolean; platform?: string }, now = Date.now()) => {
    const f = await agentsMirrorOf(core, grant, now);
    assert.ok(f.mirror && f.gw?.length, "有 dispatch 才有镜像与直连");
    assert.equal(f.gw![0]!.base, "https://gw.example.com/api/v1");
    const src: AgentsSrc = { mirror: f.mirror!, gw: { [id]: { ws: await (await gw.fetch("https://gw.example.com/api/v1/workspace")).json(), ...(q.quota || q.full ? { quota: gw.quota() } : {}) } } };
    return composeAgents(src, q, now);
  };
  return { gw, id, store, core, grant, bridge, do_, replica };
}

// 读数用完没给恢复时刻时按读的那一刻加保留期, 两边各按自己读的时刻算, 差几毫秒
const norm = (x: CtxAgents, at?: number) => JSON.parse(JSON.stringify(x, (k, v) => (k === "quotaResetAt" && at !== undefined && Math.abs(v - at) < 1000 ? at : v)));
const same = (a: CtxAgents, b: CtxAgents) => {
  const at = a.agents.find((x) => x.quotaResetAt)?.quotaResetAt;
  assert.deepEqual(norm(b, at), norm(a, at));
};

test("#1803 不带额度, 带额度, 分组, 平台, 只要满额, pick: 读副本合成与主 DO 逐字一致", async () => {
  const t = await setup();
  const cases: Array<[string, { quota: boolean; pick?: boolean; group?: string; full?: boolean; platform?: string }]> = [
    ["", { quota: false }],
    ["?quota=1", { quota: true }],
    ["?pick=1", { quota: true, pick: true }],
    ["?quota=1&group=AIOA使用中", { quota: true, group: "AIOA使用中" }],
    ["?quota=1&platform=hark", { quota: true, platform: "hark" }],
    ["?quota=1&full=1", { quota: true, full: true }],
  ];
  for (const [q, v] of cases) {
    const r = await t.replica(v);
    assert.ok("reply" in r, `${q} 应由副本答: ${JSON.stringify(r)}`);
    same(await t.do_(q), r.reply);
  }
});

test("#1803 桥接在跑与报到, 额度记号, 拒接与已知额度并进行里, 仍逐字一致", async () => {
  const t = await setup();
  const b2 = await t.bridge("写手-甲", "bot2", "a2");
  t.store.bridge({ gid: b2.id, seq: 9, room: ROOM, gateway: t.id, mid: "m9", state: "forwarded", reason: "", at: Date.now() - 1000, done: 0 });
  await t.bridge("测试-乙", "bot3", "a3");
  markQuotaOut(ISSUER, t.id, "bot1", Date.now() + HOUR);
  await t.do_("?quota=1");
  for (const [q, v] of [["?quota=1", { quota: true }], ["?pick=1", { quota: true, pick: true }], ["", { quota: false }]] as const) {
    const r = await t.replica(v);
    assert.ok("reply" in r, `${q}: ${JSON.stringify(r)}`);
    same(await t.do_(q), r.reply);
    assert.equal(r.reply.agents.find((a) => a.agentId === "bot2")?.busySource, "run", "等回调的桥接发送算在跑");
    assert.equal(r.reply.agents.find((a) => a.agentId === "bot1")?.quotaOut, true, "忙的照标不移");
  }
});

test("#1803 主 DO 这次会动状态的交回: 要移出待命池, 额度换档要预警, 选人要补额度, 有非 core 切面", async () => {
  const t = await setup();
  t.gw.used.a4 = 100;
  assert.deepEqual(await t.replica({ quota: true }), { fallback: "recycle" }, "a4 读数用完且空闲在未使用下: 主 DO 会移组");
  t.gw.used.a4 = 20;
  await t.bridge("测试-乙", "bot3", "a3");
  assert.deepEqual(await t.replica({ quota: true }), { fallback: "seen" }, "接在 a3 上的令牌还没判过越线: 主 DO 拿到读数会判");
  await t.do_("?quota=1");
  await new Promise((r) => setTimeout(r, 20));
  assert.ok("reply" in (await t.replica({ quota: true })), "主 DO 判过 (档与状态进镜像) 后副本可答");
  for (const k of Object.keys(t.gw.used)) t.gw.used[k] = 99;
  t.gw.ws.bots.push({ id: "bot5", name: "新人", groupId: "g2", activeAccountId: "a5" });
  t.gw.ws.accounts.a5 = { id: "a5", handle: "five@x.com" };
  assert.deepEqual(await t.replica({ quota: true, pick: true }), { fallback: "fill" }, "没有可派且有额度未知的空闲候选: 主 DO 会单查额度");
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
  const r = await t.replica({ quota: true });
  assert.ok("reply" in r, JSON.stringify(r));
  same(await t.do_("?quota=1"), r.reply);
});
