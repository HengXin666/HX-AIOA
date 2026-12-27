import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxGatewayAgent, CtxGrant, CtxPerm } from "@hx-aioa/protocol";
import { rankDispatch } from "../../protocol/src/v1/agent-pick";
import { CloudAgentService } from "../src/cloud-agent/service";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { normalizeWorkspace } from "@hx-aioa/protocol";
import { metaBody } from "@hx-aioa/protocol";
import { bridgeCore, patchCore, placeCore, sendCore } from "../src/ctx/dispatch";
import { agents } from "../src/ctx/agents-route";
import { sendSession } from "../src/ctx/grant-points";
import { CtxStore } from "../src/ctx/store";
import { ApiFail } from "../src/http";
import { memSql } from "./sql";
// #1929: 可派要按量剩余够 1M
const BIG = [{ label: "今日额度", used: 0, limit: 8_000_000, unit: "token" as const }];

// BotArk 本地锁定与本地使用: 锁定信号取 OR (localLocks / account.localLocked / bot.localLocked / group 链 localLocked / 本地锁定叶子);
// 「本地使用中/<平台>/使用中」(group.localUsage=true) 只是桌面展示标记, 仍可远程调度。
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_lock";

type Raw = Record<string, unknown>;

function baseTree() {
  const groups: Raw[] = [
    { id: "g_root_aioa", name: "AIOA使用中", order: 0 },
    { id: "g_aioa_hark", name: "Hark", parentId: "g_root_aioa" },
    { id: "g_aioa_work", name: "调度中", parentId: "g_aioa_hark" },
    { id: "g_root_local", name: "本地使用中", order: 1 },
    { id: "g_local_hark", name: "Hark", parentId: "g_root_local", localUsage: true },
    { id: "g_local_using", name: "使用中", parentId: "g_local_hark", localUsage: true },
    { id: "g_lock_parent", name: "锁目录", parentId: "g_root_local", localLocked: true },
    { id: "g_lock_child", name: "子组", parentId: "g_lock_parent" },
    { id: "g_lock_leaf", name: "本地锁定", parentId: "g_local_hark" },
    { id: "g_root_idle", name: "未使用", order: 2 },
    { id: "g_idle_hark", name: "Hark", parentId: "g_root_idle" },
    { id: "g_idle_free", name: "空闲", parentId: "g_idle_hark" },
  ];
  const bots: Raw[] = [
    { id: "bot_local", name: "桌面在用", groupId: "g_local_using", activeAccountId: "acc_local" },
    { id: "bot_lock_grp", name: "锁组里的", groupId: "g_lock_child", activeAccountId: "acc_lock_grp" },
    { id: "bot_lock_leaf", name: "锁叶里的", groupId: "g_lock_leaf", activeAccountId: "acc_lock_leaf" },
    { id: "bot_acc_flag", name: "账号锁", groupId: "g_idle_free", activeAccountId: "acc_flag" },
    { id: "bot_bot_flag", name: "Bot锁", groupId: "g_idle_free", activeAccountId: "acc_botflag" },
    { id: "bot_in_locks", name: "Handle锁", groupId: "g_idle_free", activeAccountId: "acc_locks" },
    { id: "bot_aioa", name: "AIOA待命", groupId: "g_aioa_work", activeAccountId: "acc_aioa" },
    { id: "bot_idle", name: "空闲候选", groupId: "g_idle_free", activeAccountId: "acc_idle" },
  ];
  const accounts: Raw = {
    acc_local: { id: "acc_local", handle: "local@x.com", platform: "hark" },
    acc_lock_grp: { id: "acc_lock_grp", handle: "lockgrp@x.com", platform: "hark" },
    acc_lock_leaf: { id: "acc_lock_leaf", handle: "lockleaf@x.com", platform: "hark" },
    acc_flag: { id: "acc_flag", handle: "accflag@x.com", platform: "hark", localLocked: true },
    acc_botflag: { id: "acc_botflag", handle: "botflag@x.com", platform: "hark" },
    acc_locks: { id: "acc_locks", handle: "InLocks@X.com", platform: "hark" },
    acc_aioa: { id: "acc_aioa", handle: "aioa@x.com", platform: "hark" },
    acc_idle: { id: "acc_idle", handle: "idle@x.com", platform: "hark" },
  };
  for (const b of bots) if (b.id === "bot_bot_flag") b.localLocked = true;
  return { groups, bots, accounts, localLocks: ["inlocks@x.com"] };
}

function fakeGateway(ws: ReturnType<typeof baseTree>) {
  const sent: Array<{ path: string; text: string }> = [];
  const calls = { meta: 0, quota: 0 };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const k = `${init?.method ?? "GET"} ${path}`;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "GET /quota") return (calls.quota++, Response.json({ ok: true, quotas: Object.keys(ws.accounts).map((accountId) => ({ accountId, quota: { dailyUsed: 800_000, dailyLimit: 8_000_000 } })) }));
    if (k.startsWith("GET /accounts/") && k.endsWith("/quota")) return Response.json({ ok: true, quota: { dailyUsed: 800_000, dailyLimit: 8_000_000 } });
    if (k === "POST /workspace/metadata") {
      calls.meta++;
      ws.groups = body.groups;
      const byHandle = new Map(Object.values(ws.accounts).map((a) => [(a as Raw).handle as string, (a as Raw).id as string]));
      for (const b of body.bots as Array<{ matchHandle: string; name: string; groupId: string }>) {
        const id = byHandle.get(b.matchHandle);
        for (const bot of ws.bots) if (bot.activeAccountId === id) Object.assign(bot, { name: b.name, groupId: b.groupId });
      }
      return Response.json({ ok: true });
    }
    if (/\/messages$/.test(path) && k.startsWith("POST")) {
      sent.push({ path, text: body.text });
      return Response.json({ ok: true, messageId: `m_${sent.length}`, accountId: body.accountId ?? "acc_aioa", projectId: body.projectId ?? "p1" });
    }
    if (k.includes("/projects") && k.startsWith("POST")) return Response.json({ ok: true, project: { id: "p_new", title: body.title } });
    return Response.json({ ok: false, error: { message: `未 mock: ${k}` } }, { status: 404 });
  };
  return { sent, calls, fetch: fetch as typeof globalThis.fetch };
}

// 人员池要读没接成记录 (#1299) 与开着的回合 (#1350), 手搓的几样方法跟不上, 用真 CtxStore (空库) 做存储
function mockStore() {
  return new CtxStore(memSql());
}

async function setup(ws = baseTree()) {
  const gw = fakeGateway(ws);
  const sql = memSql();
  const svcs = new Map<string, CloudAgentService>();
  const of = (uid: string) => svcs.get(uid) ?? (svcs.set(uid, new CloudAgentService(env, sql, "t_gateway", gw.fetch, "t_sent", "t_delivery", uid)), svcs.get(uid)!);
  const mine = await of(ISSUER).add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const hub = { of, ownerOf: (g: string) => (g === mine.id ? ISSUER : null) };
  const send = SESSION_SEND_ASPECTS["agent.session.send"]!;
  const core = {
    ctx: { store: mockStore() },
    l2a: {
      on: () => true,
      get: () => hub,
      aspects: (p: string) => (p === "agent.session.send" ? [{ plugin: "cloud", run: (x: never, next: never) => send(hub as never, { point: "agent.session.send", input: x }, next, {} as never) }] : []),
    },
  } as never;
  const grant: CtxGrant = { id: "ctx_l", name: "本地 Claude", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"] as CtxPerm[], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  return { gw, ws, mine: mine.id, core, grant };
}

const isLockedErr = (e: unknown) => e instanceof ApiFail && e.status === 403 && e.code === "account_locked_local_only" && /仅本地使用/.test(e.message) && /本地锁定/.test(e.message) && /@/.test(e.message);

test("锁定判定覆盖 localLocks / account.localLocked / bot.localLocked / group 链 localLocked / 本地锁定 叶子 (OR)", () => {
  const ws = normalizeWorkspace({ workspace: baseTree() });
  assert.equal(ws.accounts.length, 8);
  assert.deepEqual(ws.localLocks, ["inlocks@x.com"]);
  assert.equal(ws.groups.find((g) => g.id === "g_lock_parent")?.localLocked, true);
  assert.equal(ws.groups.find((g) => g.id === "g_local_using")?.localUsage, true);
  assert.equal(ws.accounts.find((a) => a.id === "acc_flag")?.localLocked, true);
  const body = metaBody(ws);
  const names = body.groups.map((g) => `${g.id}:${g.name}`);
  assert.ok(names.includes("g_lock_leaf:本地锁定"), "空的「本地锁定」叶子不被回收");
  assert.ok(names.includes("g_local_using:使用中"), "group.localUsage=true 的组不被回收");
  assert.ok(body.groups.find((g) => g.id === "g_lock_parent")?.localLocked === true, "groupBody 透传 localLocked");
  assert.ok(body.groups.find((g) => g.id === "g_local_using")?.localUsage === true, "groupBody 透传 localUsage");
});

test("a) 锁定账号不进 pick/rankDispatch, ctx send / bridge / place / patch 拒绝且不发消息到网关", async () => {
  const t = await setup();
  const r = await agents({ core: t.core, grant: t.grant, url: new URL("https://aioa.example.com/api/v1/ctx/agents?pick=1"), params: [], req: new Request("https://aioa.example.com") } as never);
  const data = (await r.json()) as { agents: CtxGatewayAgent[]; pick: CtxGatewayAgent[] };
  const pickIds = data.pick.map((a) => a.agentId);
  for (const id of ["bot_lock_grp", "bot_lock_leaf", "bot_acc_flag", "bot_bot_flag", "bot_in_locks"]) {
    assert.ok(!pickIds.includes(id), `${id} 不应被 rankDispatch/pick 选中`);
    assert.equal(data.agents.find((a) => a.agentId === id)?.localOnly, true, `${id} 应标 localOnly`);
  }
  // 「本地使用中/Hark/使用中」(localUsage=true, 未锁定) 不是锁定: 可进选人, 但不标 attached
  assert.ok(!data.agents.find((a) => a.agentId === "bot_local")?.localOnly);
  // 额度读不出的也不派 (#1495, 38fd2d7ba), 两个都给同样有额度的读数, 只差 localOnly
  assert.deepEqual(rankDispatch([{ gateway: t.mine, agentId: "x", busy: false, localOnly: true, quotaLeft: 90, quotaMeters: BIG }, { gateway: t.mine, agentId: "y", busy: false, quotaLeft: 90, quotaMeters: BIG }]).map((a) => a.agentId), ["y"]);

  for (const id of ["bot_lock_grp", "bot_lock_leaf", "bot_acc_flag", "bot_bot_flag", "bot_in_locks"]) {
    const before = [t.gw.sent.length, t.gw.calls.meta];
    await assert.rejects(sendCore(t.core)({ grant: t.grant, req: { gateway: t.mine, agentId: id, text: "干活" } }), isLockedErr);
    await assert.rejects(sendCore(t.core)({ grant: t.grant, req: { gateway: t.mine, agentId: id, text: "干活", projectId: "p_exist" } }), isLockedErr);
    await assert.rejects(sendCore(t.core)({ grant: t.grant, req: { gateway: t.mine, agentId: id, text: "干活", fresh: true } }), isLockedErr);
    await assert.rejects(bridgeCore(t.core, new URL("https://aioa.example.com"))({ grant: t.grant, req: { gateway: t.mine, agentId: id, room: "1", name: "网关-甲" } }), isLockedErr);
    await assert.rejects(placeCore(t.core)({ grant: t.grant, gateway: t.mine, agentId: id, name: "网关-甲" }), isLockedErr);
    await assert.rejects(patchCore(t.core)({ grant: t.grant, gateway: t.mine, agentId: id, patch: { group: "g_idle_free" } }), isLockedErr);
    assert.deepEqual([t.gw.sent.length, t.gw.calls.meta], before, `${id} 被拒时不能发消息也不能改远端分组`);
  }
});

test("b) workspace.localLocks 命中但分组未标锁时同样拒绝; sendSession 兜底 (无 accountId 直发 svc.send) 也拦截", async () => {
  const ws = baseTree();
  ws.localLocks = ["aioa@x.com"];
  const t = await setup(ws);
  await assert.rejects(sendCore(t.core)({ grant: t.grant, req: { gateway: t.mine, agentId: "bot_aioa", text: "hi" } }), isLockedErr);
  // accountId 指向锁定账号 (如桥接转发时按账号发) 也拦
  await assert.rejects(sendSession(t.core, { uid: t.grant.uid, gateway: t.mine, agentId: "bot_aioa", accountId: "acc_aioa", title: "t", text: "hi" }), isLockedErr);
  await assert.rejects(sendSession(t.core, { uid: t.grant.uid, gateway: t.mine, agentId: "bot_aioa", title: "t", text: "hi" }), isLockedErr);
  assert.equal(t.gw.sent.length, 0);
});

test("c) AIOA使用中 / 未使用 普通 Agent 不受影响, 可正常 send / place", async () => {
  const t = await setup();
  const r = await agents({ core: t.core, grant: t.grant, url: new URL("https://aioa.example.com/api/v1/ctx/agents?pick=1"), params: [], req: new Request("https://aioa.example.com") } as never);
  const data = (await r.json()) as { pick: CtxGatewayAgent[] };
  assert.ok(data.pick.some((a) => a.agentId === "bot_aioa"), "AIOA使用中 普通 Agent 正常进 pick");
  assert.ok(data.pick.some((a) => a.agentId === "bot_local"), "本地使用中 非锁定 (localUsage) Agent 仍可被远程调度");
  // 收活的要正规接入 (#2061): bot_idle 接过 (接入说明直送到它当前对话)
  const st = (t.core as unknown as { ctx: { store: { grants: (uid: string) => CtxGrant[] } } }).ctx.store;
  const had = st.grants.bind(st);
  st.grants = (uid: string) => [...had(uid), { ...t.grant, id: "ctx_idle", target: { gateway: t.mine, agentId: "bot_idle" }, delivered: 1, inits: ["@current"] }];
  const s = await sendCore(t.core)({ grant: t.grant, req: { gateway: t.mine, agentId: "bot_idle", text: "正常任务" } });
  assert.equal(s.agentId, "bot_idle");
  assert.equal(t.gw.sent.length, 1);
  const p = await placeCore(t.core)({ grant: t.grant, gateway: t.mine, agentId: "bot_idle", name: "网关-乙" });
  assert.deepEqual(p.path.slice(0, 1), ["AIOA使用中"]);
  assert.ok(t.gw.calls.meta >= 1);
});
