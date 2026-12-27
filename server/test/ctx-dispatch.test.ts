import assert from "node:assert/strict";
import { test } from "node:test";
import { CONNECT_OPTIONS, type CtxAgents, type CtxDispatched, type CtxDispatchReply, type CtxGatewayAgent, type CtxGrant, type CtxPerm } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { dispatch, dispatchReply, patchAgent } from "../src/ctx/dispatch";
import { agents } from "../src/ctx/agents-route";
import { CtxStore } from "../src/ctx/store";
import { ApiFail } from "../src/http";
import { DEFAULT_BOOK } from "../src/prompts/book";
import { memSql } from "./sql";

// #861: 外接令牌有 dispatch 权限才能看见并调度颁发人网关里的云 Agent; 只碰颁发人自己的网关
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_in";
const OTHER = "u_other";

function fakeGateway() {
  const sent: Array<{ path: string; text: string }> = [];
  const messages = [{ id: "m1", role: "user", text: "做 A", createdAt: 1 }] as Array<Record<string, unknown>>;
  const ws = {
    groups: [{ id: "g1", name: "工作" }, { id: "g2", name: "[工作区]" }],
    bots: [{ id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1", activityBusy: true, activityText: "正在搜索" } as Record<string, unknown>, { id: "bot2", name: "写手", groupId: "g2", activeAccountId: "a2" }],
    accounts: { a1: { id: "a1", handle: "me@x.com", platform: "hark" }, a2: { id: "a2", handle: "two@x.com" } } as Record<string, { id: string; handle: string; platform?: string }>,
  };
  const calls = { accountQuota: 0, meta: 0 };
  // #1158 P3: 各账号当天已用 (满 100), 与 bot2 发活回 402
  const state = { used: { a1: 40, a2: 0 } as Record<string, number>, fail402: false, limit: 100 };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const k = `${init?.method ?? "GET"} ${path}`;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "GET /accounts/a1/quota") return (calls.accountQuota++, Response.json({ ok: true, accountId: "a1", quota: { dailyUsed: 40, dailyLimit: 100 } }));
    if (k === "GET /quota") return Response.json({ ok: true, quotas: Object.entries(state.used).map(([accountId, dailyUsed]) => ({ accountId, quota: { dailyUsed: (dailyUsed * state.limit) / 100, dailyLimit: state.limit } })) });
    if (k === "POST /workspace/metadata") {
      calls.meta++;
      ws.groups = body.groups;
      const byHandle = new Map(Object.values(ws.accounts).map((a) => [a.handle, a.id]));
      for (const b of body.bots as Array<{ matchHandle: string; name: string; groupId: string }>) for (const bot of ws.bots) if (bot.activeAccountId === byHandle.get(b.matchHandle)) Object.assign(bot, { name: b.name, groupId: b.groupId });
      return Response.json({ ok: true });
    }
    // #880: 网关回带来源前缀的 messageId, 会话列表里是去掉前缀的
    if (k === "POST /bots/bot1/messages" && body.text === "做 C") return (sent.push({ path, text: body.text }), messages.push({ id: `h${sent.length}`, role: "user", text: body.text, createdAt: 10 + sent.length }), Response.json({ ok: true, messageId: `hark_h${sent.length}`, accountId: "a1", projectId: "p1" }));
    if (k === "POST /bots/bot2/messages" && state.fail402) return Response.json({ ok: false, error: { message: "额度用完" } }, { status: 402 });
    if (k === "POST /bots/bot2/messages") return (sent.push({ path, text: body.text }), Response.json({ ok: true, messageId: "m7", accountId: "a2", projectId: "p7" }));
    if (k === "POST /bots/bot1/messages") return (sent.push({ path, text: body.text }), Response.json({ ok: true, messageId: "m1", accountId: "a1", projectId: "p1" }));
    if (k === "POST /accounts/a1/projects") return Response.json({ ok: true, project: { id: "p9", title: body.title } });
    if (k === "POST /accounts/a1/projects/p9/messages") return (sent.push({ path, text: body.text }), Response.json({ ok: true, messageId: "m5" }));
    if (k === "GET /accounts/a1/projects/p1/messages") return Response.json({ ok: true, messages });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  const seed = async (groups: Array<Record<string, unknown>>) => void (ws.groups = groups as never);
  return { sent, messages, calls, state, seed, ws, fetch: fetch as typeof globalThis.fetch };
}

async function setup() {
  const gw = fakeGateway();
  const sql = memSql();
  const svcs = new Map<string, CloudAgentService>();
  const of = (uid: string) => svcs.get(uid) ?? (svcs.set(uid, new CloudAgentService(env, sql, "t_gateway", gw.fetch, "t_sent", "t_delivery", uid)), svcs.get(uid)!);
  const mine = await of(ISSUER).add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const theirs = await of(OTHER).add({ name: "别人的", base: "https://gw.example.com", token: "tok" }, 1);
  const hub = { of, ownerOf: (g: string) => (g === mine.id ? ISSUER : g === theirs.id ? OTHER : null) };
  const send = SESSION_SEND_ASPECTS["agent.session.send"]!;
  // #2061: 收活的 Agent 要有正规接入 (颁发人名下接它的令牌); bot1 / bot2 都接过, 接入说明直送到它们当前对话
  const peers: CtxGrant[] = ["bot1", "bot2"].map((agentId) => ({ id: `ctx_${agentId}`, name: agentId, uid: ISSUER, kind: "cloud-user", scope: { kind: "room", channel: "1" }, perms: ["read"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15, delivered: 1, inits: ["@current"], target: { gateway: mine.id, agentId } }));
  const core = {
    l2a: {
      on: () => true,
      get: () => hub,
      aspects: (p: string) => (p === "agent.session.send" ? [{ plugin: "cloud", run: (x: never, next: never) => send(hub as never, { point: "agent.session.send", input: x }, next, {} as never) }] : []),
    },
  } as never;
  const grant = (perms: CtxPerm[]): CtxGrant => ({ id: "ctx_1", name: "本地 Claude", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms, triggers: ["mention"], prefix: "", created: 1, expires: 9e15 });
  const req = (g: CtxGrant, method: string, path: string, body?: unknown, params: string[] = []) => {
    const url = new URL(`https://aioa.example.com${path}`);
    return { core, grant: g, url, params, req: new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) }) } as never;
  };
  // 发活的用例接上令牌表 (列表类用例不碰 ctx)
  const connect = () => Object.assign(core as object, { ctx: { base: "https://aioa.example.com", stream: { asked: () => undefined }, store: storeWith({ grants: (uid: string) => peers.filter((x) => x.uid === uid), grant: (id: string) => peers.find((x) => x.id === id) ?? null, update: (x: CtxGrant) => void peers.splice(peers.findIndex((y) => y.id === x.id), 1, x) }) }, prompts: DEFAULT_BOOK, chats: { chat: () => ({ title: "群1" }) } });
  return { gw, mine: mine.id, theirs: theirs.id, grant, req, of, peers, connect };
}

// 人员池与选人读没接成记录 (#1299) 和开着的回合 (#1350): 各用例只换自己关心的几样方法, 其余走真 CtxStore (空库)
const storeWith = (over: Record<string, unknown> = {}) => Object.assign(new CtxStore(memSql()), over);
const forbidden = (e: unknown) => e instanceof ApiFail && e.status === 403;
const read = async <T>(r: Response): Promise<T> => (await r.json()) as T;

test("有 dispatch: 列出颁发人自己网关的 Agent (忙闲, 额度), 发活, 按 messageId 取回复", async () => {
  const t = await setup();
  const list0 = t.connect;
  const g = t.grant(["read", "dispatch"]);
  const list = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?quota=1")));
  assert.deepEqual(list.agents[0], { gateway: t.mine, gatewayName: "VPS", agentId: "bot1", name: "助理", accountId: "a1", platform: "hark", groupId: "g1", group: "工作", busy: true, busySource: "gateway", activity: "正在搜索", quotaLeft: 60, quotaFull: false, quotaMeters: [{ label: list.agents[0]!.quotaMeters![0]!.label, used: 40, limit: 100, unit: "token" }] }, "只有颁发人的网关");
  assert.equal(list.agents.length, 2);
  list0();
  const sent = await read<CtxDispatched>(await dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot1", text: "做 A" })));
  assert.deepEqual(sent, { messageId: "m1", gateway: t.mine, agentId: "bot1", accountId: "a1", projectId: "p1" });
  let r = await read<CtxDispatchReply>(await dispatchReply(t.req(g, "GET", "/api/v1/ctx/dispatch/m1", undefined, ["m1"])));
  assert.equal(r.pending, true, "还没回");
  t.gw.messages.push({ id: "m2", role: "assistant", text: "A 做完了", createdAt: 2, replyTo: "m1", jobStatus: "done" });
  r = await read<CtxDispatchReply>(await dispatchReply(t.req(g, "GET", "/api/v1/ctx/dispatch/m1", undefined, ["m1"])));
  assert.equal(r.text, "A 做完了");
  const fresh = await read<CtxDispatched>(await dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot1", text: "做 B", fresh: true })));
  assert.deepEqual([fresh.accountId, fresh.projectId, fresh.messageId], ["a1", "p9", "m5"], "新开对话");
  // #2061: 接入说明直送过的当前对话只发活本身; 新开对话先带初始化说明原文 (agent-init) 再给活, 记下这个对话已初始化
  assert.equal(t.gw.sent[0]!.text, "做 A");
  const last = t.gw.sent.at(-1)!.text;
  assert.match(last, /^你是 HX-AIOA \(服务地址 https:\/\/aioa\.example\.com\) 里的云 Agent "bot1"。以后我要你做的事都发在这个对话里/);
  assert.ok(last.endsWith("\n\n做 B"), "原文之后才是活");
  assert.deepEqual(t.peers[0]!.inits, ["@current", "p9"]);
});

test("#2061 没正规接入的 Agent: 派活明确拦下 409 报错, 什么都不发", async () => {
  const { ERR_NOT_CONNECTED } = await import("../src/ctx/dispatch");
  const t = await setup();
  const g = t.grant(["read", "dispatch"]);
  t.connect();
  t.peers.splice(0);
  await assert.rejects(dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot1", text: "续派 #1" })), (e: unknown) => e instanceof ApiFail && e.status === 409 && e.message === ERR_NOT_CONNECTED);
  assert.equal(t.gw.sent.length, 0);
});

test("#880: 网关回 hark_ 前缀的 messageId 也取得到回复 (整回合); 同一 cid 重发只真发一次", async () => {
  const t = await setup();
  t.connect();
  const g = t.grant(["dispatch"]);
  const body = { gateway: t.mine, agentId: "bot1", text: "做 C", cid: "k1" };
  const sent = await read<CtxDispatched>(await dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", body)));
  const again = await read<CtxDispatched>(await dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", body)));
  assert.equal(sent.messageId, "hark_h1");
  assert.deepEqual(again, { ...sent, dup: true }, "同一 cid 回原结果并标 dup (#998)");
  assert.equal(t.gw.sent.length, 1, "只真发一次");
  const get = async () => read<CtxDispatchReply>(await dispatchReply(t.req(g, "GET", `/api/v1/ctx/dispatch/${sent.messageId}`, undefined, [sent.messageId])));
  assert.equal((await get()).pending, true);
  t.gw.messages.push({ id: "c1", role: "assistant", text: "先查一下", createdAt: 20, toolCalls: [{ name: "grep", status: "done" }] }, { id: "c2", role: "assistant", text: "C 做完了", createdAt: 21 });
  const r = await get();
  assert.equal(r.pending, false);
  assert.equal(r.text, "先查一下\n\nC 做完了");
  await assert.rejects(dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { ...body, cid: "" })), (e: unknown) => e instanceof ApiFail && e.status === 400);
});

test("没有 dispatch 权限 403; 别人的网关 403; 别人网关的派活取不到", async () => {
  const t = await setup();
  const no = t.grant(["read", "send"]);
  await assert.rejects(agents(t.req(no, "GET", "/api/v1/ctx/agents")), forbidden);
  await assert.rejects(dispatch(t.req(no, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot1", text: "x" })), forbidden);
  await assert.rejects(dispatchReply(t.req(no, "GET", "/api/v1/ctx/dispatch/m1", undefined, ["m1"])), forbidden);
  const g = t.grant(["dispatch"]);
  await assert.rejects(dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.theirs, agentId: "bot1", text: "x" })), forbidden);
  assert.equal(t.gw.sent.length, 0, "什么也没发");
  await t.of(OTHER).send(t.theirs, "bot1", "别人发的");
  await assert.rejects(dispatchReply(t.req(g, "GET", "/api/v1/ctx/dispatch/m1", undefined, ["m1"])), (e: unknown) => e instanceof ApiFail && e.status === 404);
});

test("接入窗口: dispatch 可选但默认不勾", () => {
  const perms = CONNECT_OPTIONS.local.find((o) => o.id === "perms")!;
  assert.ok(perms.choices.some((c) => c.value === "dispatch"));
  assert.ok(!perms.initial.includes("dispatch"));
});

test("#877 列表: 带网关分组名; 额度每个网关只打一次 GET /quota (不逐个账号查); --group 只列一组, --full 只列额度满的; 派的活在跑也算忙", async () => {
  const t = await setup();
  const g = t.grant(["dispatch"]);
  const list = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?quota=1")));
  assert.equal(t.gw.calls.accountQuota, 0, "不逐个账号查额度");
  const two = list.agents.find((a) => a.agentId === "bot2")!;
  assert.deepEqual([two.group, two.busy, two.quotaLeft, two.quotaFull], ["满额度", false, 100, true], "#906 [工作区] 迁成 未使用/满额度");
  assert.deepEqual(list.groups?.map((x) => [x.name, x.parentId ?? "", x.count]), [["AIOA使用中", "", 0], ["本地使用中", "", 0], ["未使用", "", 0], ["工作", "g_root_idle", 1], ["满额度", "g_root_idle", 1]]);
  const grp = await read<CtxAgents>(await agents(t.req(g, "GET", `/api/v1/ctx/agents?group=${encodeURIComponent("满额度")}`)));
  assert.deepEqual(grp.agents.map((a) => a.agentId), ["bot2"]);
  assert.equal(grp.agents[0]!.quotaLeft, undefined, "没要额度不查");
  const full = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?full=1")));
  assert.deepEqual(full.agents.map((a) => a.agentId), ["bot2"]);
  // 收活的要正规接入 (#2061): 接过但不在桥接, 列表照旧
  Object.assign((t.req(g, "GET", "/") as unknown as { core: object }).core, { prompts: DEFAULT_BOOK, ctx: { stream: { asked: () => undefined }, store: storeWith({ grants: () => t.peers.map((x) => ({ ...x, kind: "local" as const })) }) } });
  await dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot2", text: "写 README" }));
  const after = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents")));
  const busy = after.agents.find((a) => a.agentId === "bot2")!;
  assert.deepEqual([busy.busy, busy.busySource], [true, "run"], "网关快照不报忙时, 经本服务派的活还在跑也算忙");
});

test("#906 --group 认路径: 一级连子孙一起列, A/B 只列那一组, 末级名也行; 移组认路径, 同名要写全路径", async () => {
  const t = await setup();
  const g = t.grant(["dispatch"]);
  const ids = async (q: string) => (await read<CtxAgents>(await agents(t.req(g, "GET", `/api/v1/ctx/agents?group=${encodeURIComponent(q)}`)))).agents.map((a) => a.agentId).sort();
  assert.deepEqual(await ids("未使用"), ["bot1", "bot2"]);
  assert.deepEqual(await ids("未使用/满额度"), ["bot2"]);
  assert.deepEqual(await ids(" 未使用 / 工作 "), ["bot1"]);
  assert.deepEqual(await ids("满额度"), ["bot2"]);
  assert.deepEqual(await ids("AIOA使用中"), []);
  assert.deepEqual(await ids("AIOA使用中/满额度"), []);
  const patch = (body: unknown) => patchAgent(t.req(g, "PATCH", `/api/v1/ctx/agents/${t.mine}/bot2`, body, [t.mine, "bot2"]));
  const moved = await read<CtxGatewayAgent>(await patch({ group: "未使用/工作" }));
  assert.deepEqual([moved.groupId, moved.group], ["g1", "工作"]);
  await assert.rejects(patch({ group: "AIOA使用中" }), (e: unknown) => e instanceof ApiFail && e.status === 409, "一级根不直接挂 Agent");
});

test("#877 改名与移组: 经网关工作区元数据接口改; 分组按名或 id 找, 没有 404, --create 新建; 没有 dispatch 403", async () => {
  const t = await setup();
  const g = t.grant(["dispatch"]);
  const patch = (body: unknown, id = "bot2") => patchAgent(t.req(g, "PATCH", `/api/v1/ctx/agents/${t.mine}/${id}`, body, [t.mine, id]));
  const renamed = await read<CtxGatewayAgent>(await patch({ name: "写手 2 号" }));
  assert.deepEqual([renamed.name, renamed.group], ["写手 2 号", "满额度"]);
  const moved = await read<CtxGatewayAgent>(await patch({ group: "工作" }));
  assert.deepEqual([moved.groupId, moved.group], ["g1", "工作"]);
  await assert.rejects(patch({ group: "不存在" }), (e: unknown) => e instanceof ApiFail && e.status === 404);
  const made = await read<CtxGatewayAgent>(await patch({ group: "新组", create: true }));
  assert.equal(made.group, "新组");
  const list = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?group=新组")));
  assert.deepEqual(list.agents.map((a) => [a.agentId, a.name]), [["bot2", "写手 2 号"]], "网关侧真的改了");
  await assert.rejects(patch({}), (e: unknown) => e instanceof ApiFail && e.status === 400);
  await assert.rejects(patchAgent(t.req(t.grant(["read"]), "PATCH", `/api/v1/ctx/agents/${t.mine}/bot2`, { name: "x" }, [t.mine, "bot2"])), forbidden);
});

// #893: 调度经桥接接入群 / 议题; 形状不对 400, 没 dispatch 403 (读群与网关归属的校验同 dispatch, 由 e2e 覆盖)
test("桥接调度: 形状与权限", async () => {
  const { dispatchBridge } = await import("../src/ctx/bridge-worker");
  const t = await setup();
  const call = (g: CtxGrant, body: unknown) => dispatchBridge(t.req(g, "POST", "/api/v1/ctx/dispatch-bridge", body)).then((r) => r.status, (e: ApiFail) => e.status);
  assert.equal(await call(t.grant(["read", "dispatch"]), { gateway: t.mine, agentId: "bot1" }), 400, "缺 room");
  assert.equal(await call(t.grant(["read", "dispatch"]), { gateway: t.mine, agentId: "bot1", room: "1", topic: -1 }), 400, "topic 不对");
  assert.equal(await call(t.grant(["read", "dispatch"]), { gateway: t.mine, agentId: "bot1", room: "1" }), 400, "#906 缺 name");
  assert.equal(await call(t.grant(["read", "dispatch"]), { gateway: t.mine, agentId: "bot1", room: "1", name: "白泽" }), 400, "#906 name 不是 业务职位-小名");
  assert.equal(await call(t.grant(["read", "send"]), { gateway: t.mine, agentId: "bot1", room: "1", name: "网关开发-白泽" }), 403, "没有 dispatch");
  assert.equal(await call(t.grant(["read", "dispatch"]), { gateway: t.mine, agentId: "bot1", room: "1", name: "网关开发-白泽", cid: "x".repeat(129) }), 400, "#998 cid 太长");
});

// #998 桥接派活幂等: 同一键只真接一次, 重试回原结果带 dup; 进行中的重试等同一次; 别的键照常
test("#998 dedupeSend: 同 cid 只接一次, 重复回原结果带 dup", async () => {
  const { dedupeSend } = await import("../src/ctx/dispatch");
  let n = 0;
  const once = () => dedupeSend("g\nbridge\nk998", async () => ({ grant: `ctx_${++n}` }));
  const [a, b] = await Promise.all([once(), once()]);
  assert.deepEqual([a, b], [{ grant: "ctx_1" }, { grant: "ctx_1", dup: true }]);
  assert.deepEqual(await once(), { grant: "ctx_1", dup: true });
  assert.equal(n, 1, "只颁一次");
  assert.deepEqual(await dedupeSend("g\nbridge\nk999", async () => ({ grant: `ctx_${++n}` })), { grant: "ctx_2" });
  assert.deepEqual(await dedupeSend(undefined, async () => ({ grant: `ctx_${++n}` })), { grant: "ctx_3" }, "没 cid 不去重");
});

// #893 接入劝导: 之前调度送达但没报到的, 再调度不铸新令牌, 在同一对话追发只读劝导; 间隔内不重发, 用尽 409
test("桥接调度未报到: 追发劝导, 间隔内幂等, 用尽报错", async () => {
  const { bridgeCore } = await import("../src/ctx/dispatch");
  const { DEFAULT_BOOK } = await import("../src/prompts/book");
  const { CTX_NUDGE_GAP_MS, CTX_NUDGE_MAX } = await import("@hx-aioa/protocol");
  const t = await setup();
  const g = t.grant(["read", "dispatch"]);
  const core = (t.req(g, "GET", "/") as unknown as { core: Record<string, unknown> }).core;
  let pending: CtxGrant = { ...t.grant(["read", "send"]), id: "ctx_p", name: "助理", kind: "cloud-user", delivered: 1, target: { gateway: t.mine, agentId: "bot1" } };
  Object.assign(core, { prompts: DEFAULT_BOOK, ctx: { store: { grants: () => [pending], update: (x: CtxGrant) => (pending = x) } } });
  const run = () => bridgeCore(core as never, new URL("https://aioa.example.com"))({ grant: g, req: { gateway: t.mine, agentId: "bot1", room: "1", name: "助理-甲" } });
  const first = await run();
  assert.equal(first.grant.id, "ctx_p", "不铸新令牌");
  assert.equal(first.nudged, 1);
  assert.equal(t.gw.sent.length, 1);
  assert.match(t.gw.sent[0]!.text, /只需要你读群/);
  assert.equal((await run()).nudged, 1, "间隔内不重发");
  assert.equal(t.gw.sent.length, 1);
  pending = { ...pending, nudged: { n: CTX_NUDGE_MAX, at: Date.now() - CTX_NUDGE_GAP_MS - 1 } };
  await assert.rejects(run(), (e: ApiFail) => e.status === 409, "用尽");
});

// #906 第 2b 片: 调度接入先移入 AIOA使用中/<平台>/调度中 并改名, 移组失败不桥接, 桥接失败改回
test("#906 调度接入落组: 按平台建 二级/调度中 再改名, 第二次复用分组; 没平台归 其他平台", async () => {
  const { placeCore } = await import("../src/ctx/dispatch");
  const t = await setup();
  const g = t.grant(["read", "dispatch"]);
  const core = (t.req(g, "GET", "/") as unknown as { core: never }).core;
  const one = await placeCore(core)({ grant: g, gateway: t.mine, agentId: "bot1", name: "网关开发-白泽" });
  assert.deepEqual([one.path, one.name], [["AIOA使用中", "Hark", "调度中"], "网关开发-白泽"]);
  const ws = await t.of(ISSUER).workspace(t.mine);
  assert.deepEqual(ws.agents.find((a) => a.id === "bot1"), { ...ws.agents.find((a) => a.id === "bot1"), groupId: one.groupId, name: "网关开发-白泽" });
  const two = await placeCore(core)({ grant: g, gateway: t.mine, agentId: "bot2", name: "写手-乙" });
  assert.deepEqual(two.path, ["AIOA使用中", "其他平台", "调度中"]);
  const again = await placeCore(core)({ grant: g, gateway: t.mine, agentId: "bot2", name: "写手-丙" });
  assert.equal(again.groupId, two.groupId, "同一路径复用分组");
  // 同步时回收空分组 (#1098, 613d9d52b): bot2 移走后原组 [工作区] 变空被回收, 所以净增 2 - 1
  const groups = (await t.of(ISSUER).workspace(t.mine)).groups;
  assert.ok(ws.groups.some((x) => x.id === "g2") && !groups.some((x) => x.id === "g2"), "bot2 原来的 [工作区] 变空后回收");
  assert.equal(groups.length, ws.groups.length + 2 - 1, "只多建了 其他平台 与它下面的 调度中");
});

test("#906 调度接入: 移组失败报错不桥接, 名字不动; 桥接失败把组和名改回去", async () => {
  const { bridgeCore } = await import("../src/ctx/dispatch");
  const t = await setup();
  const g = t.grant(["read", "dispatch"]);
  const core = (t.req(g, "GET", "/") as unknown as { core: Record<string, unknown> }).core;
  let issued = 0;
  Object.assign(core, { ctx: { store: storeWith({ grants: () => [], add: () => { issued++; throw new Error("铸令牌坏了"); } }) } });
  // 选人闸门 (#1266, 78275d8fa) 拦网关报忙的, 这里要测的是移组失败, bot1 先改成空闲
  Object.assign(t.gw.ws.bots[0]!, { activityBusy: false, activityText: "" });
  const svc = t.of(ISSUER);
  // AIOA使用中/Hark 先当叶子放个 Agent, 再往下建 调度中 就违反 "Agent 只挂叶子", 落组必失败
  await svc.updateWorkspace(t.mine, (c) => ({ groups: [...c.groups, { id: "g_h", name: "Hark", parentId: "g_root_aioa" }] }));
  await svc.patchAgent(t.mine, "bot2", { groupId: "g_h" });
  const run = (agentId: string, name: string) => bridgeCore(core as never, new URL("https://aioa.example.com"))({ grant: g, req: { gateway: t.mine, agentId, room: "1", name } });
  await assert.rejects(run("bot1", "网关开发-白泽"), (e: unknown) => e instanceof ApiFail && e.status === 409 && /没有桥接/.test(e.message));
  assert.equal(issued, 0, "移组失败不铸令牌");
  assert.equal((await svc.workspace(t.mine)).agents.find((a) => a.id === "bot1")?.name, "助理");
  const before = (await svc.workspace(t.mine)).agents.find((a) => a.id === "bot2")!;
  await assert.rejects(run("bot2", "写手-乙"));
  const after = (await svc.workspace(t.mine)).agents.find((a) => a.id === "bot2")!;
  assert.deepEqual([after.name, after.groupId], [before.name, before.groupId], "桥接失败改回原组原名");
});

test("#906 ctx agents --platform 只列这个平台", async () => {
  const t = await setup();
  const g = t.grant(["dispatch"]);
  const list = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?platform=Hark")));
  assert.deepEqual(list.agents.map((a) => [a.agentId, a.platform]), [["bot1", "hark"]]);
});

// #906 收尾: 桥接释放后回 未使用/<平台>/空闲; 还有别的有效桥接, 或已被人手移出 AIOA使用中 的不动
test("#906 释放回未使用: 移回 未使用/平台/空闲 名字不动; 另有有效桥接或已移走的不动; 不是桥接不动", async () => {
  const { placeCore, unplaceCore } = await import("../src/ctx/dispatch");
  const t = await setup();
  const g = t.grant(["read", "dispatch"]);
  const core = (t.req(g, "GET", "/") as unknown as { core: Record<string, unknown> }).core;
  const live: CtxGrant[] = [];
  Object.assign(core, { ctx: { store: { grants: () => live } } });
  const svc = t.of(ISSUER);
  await placeCore(core as never)({ grant: g, gateway: t.mine, agentId: "bot1", name: "网关开发-白泽" });
  const bridge = (id: string, agentId: string): CtxGrant => ({ ...g, id, kind: "cloud-user", expires: Date.now() + 60_000, target: { gateway: t.mine, agentId } });
  live.push(bridge("ctx_other", "bot1"));
  assert.equal(await unplaceCore(core as never)({ grant: bridge("ctx_b", "bot1") }), null, "还有别的有效桥接指着它, 不动");
  live.length = 0;
  assert.equal(await unplaceCore(core as never)({ grant: { ...bridge("ctx_b", "bot1"), kind: "local" } }), null, "不是桥接不动");
  const back = await unplaceCore(core as never)({ grant: bridge("ctx_b", "bot1") });
  assert.deepEqual([back?.path, back?.name], [["未使用", "Hark", "空闲"], "网关开发-白泽"]);
  const a = (await svc.workspace(t.mine)).agents.find((x) => x.id === "bot1");
  assert.deepEqual([a?.groupId, a?.name], [back?.groupId, "网关开发-白泽"]);
  assert.equal(await unplaceCore(core as never)({ grant: bridge("ctx_b", "bot1") }), null, "已不在 AIOA使用中, 再释放不动");
});

// #998 实测: 网关里 AIOA使用中 下已有两个同名 Hark (并发写或别的端按 id 合并留下的), 新调度要补建 调度中 时整棵树校验撞上旧重名, 409 不桥接
test("#998 调度接入: 同一级已有重名分组 Hark 时, 复用已有路径不再 409", async () => {
  const { placeCore } = await import("../src/ctx/dispatch");
  const t = await setup();
  const g = t.grant(["read", "dispatch"]);
  const core = (t.req(g, "GET", "/") as unknown as { core: never }).core;
  const svc = t.of(ISSUER);
  const first = await placeCore(core)({ grant: g, gateway: t.mine, agentId: "bot1", name: "网关开发-白泽" });
  const ws = await svc.workspace(t.mine);
  const hark = ws.groups.find((x) => x.name === "Hark")!;
  // 远端按 id 合并分组, 旧的重名 Hark (空, 没有 调度中) 排在前面
  const dup = { id: "g_dup", name: "Hark", parentId: hark.parentId };
  await t.gw.seed([dup, ...ws.groups]);
  const again = await placeCore(core)({ grant: g, gateway: t.mine, agentId: "bot2", name: "写手-乙" });
  assert.deepEqual(again.path, ["AIOA使用中", "其他平台", "调度中"], "别的平台补建分组不被旧重名挡住");
  const third = await placeCore(core)({ grant: g, gateway: t.mine, agentId: "bot1", name: "网关开发-白泽2" });
  assert.equal(third.groupId, first.groupId, "重名 Hark 里挑已有 调度中 的那个, 不新建");
  await assert.rejects(svc.updateWorkspace(t.mine, (c) => ({ groups: [...c.groups, { id: "g_new", name: "Hark", parentId: hark.parentId }] })), (e: unknown) => e instanceof ApiFail && e.status === 409, "这次新造出的重名仍拦");
});

test("#1158 ?pick=1: 已接入 (AIOA使用中 下) 空闲有额度的排前, 忙的不进, 给统计; 名字不参与", async () => {
  const t = await setup();
  // #1929: 可派要按量剩余够 1M, 这里每个账号每天 8M
  t.gw.state.limit = 8_000_000;
  await t.gw.seed([{ id: "g_root_aioa", name: "AIOA使用中" }, { id: "g_run", name: "调度中", parentId: "g_root_aioa" }, { id: "g2", name: "待命", parentId: "g_root_aioa" }, { id: "g_root_idle", name: "未使用" }]);
  const g = t.grant(["read", "dispatch"]);
  Object.assign((t.req(g, "GET", "/") as unknown as { core: object }).core, { ctx: { store: storeWith() } });
  const r = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?pick=1")));
  assert.deepEqual(r.stats, { total: 2, attached: 1, idle: 1, idleWithQuota: 1, quotaOut: 0, quotaLow: 0, quotaUnknown: 0, quotaSmall: 0, busy: 1, working: 0, pending: 0, reusable: 0 });
  assert.deepEqual(r.pick?.map((a) => [a.agentId, a.attached]), [["bot2", true]], "bot1 忙不进; bot2 在 AIOA使用中/待命 下算已接入");
  assert.equal(r.agents.length, 2, "原列表照给");
  const plain = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?quota=1")));
  assert.equal(plain.pick, undefined, "不带 pick 不给");
});

const pathIn = async (svc: CloudAgentService, gateway: string, agentId: string): Promise<string> => {
  const { groupPath } = await import("../src/ctx/dispatch");
  const ws = await svc.workspace(gateway);
  return groupPath(ws.groups, ws.agents.find((x) => x.id === agentId)!.groupId).join("/");
};
const P3_GROUPS = [{ id: "g_root_aioa", name: "AIOA使用中" }, { id: "g2", name: "待命", parentId: "g_root_aioa" }, { id: "g1", name: "调度中", parentId: "g_root_aioa" }, { id: "g_root_idle", name: "未使用" }];

test("#1158 P3 读数剩 0: 标额度用完, 空闲的移到 未使用/平台/额度用完 不进 pick; 正在干活的只标不移; 再查不再写", async () => {
  const t = await setup();
  await t.gw.seed(P3_GROUPS);
  Object.assign(t.gw.state.used, { a1: 100, a2: 100 });
  const g = t.grant(["read", "dispatch"]);
  Object.assign((t.req(g, "GET", "/") as unknown as { core: object }).core, { ctx: { store: storeWith({ grants: () => [] }) } });
  const r = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?pick=1")));
  assert.deepEqual(r.agents.map((a) => [a.agentId, a.quotaOut]), [["bot1", true], ["bot2", true]]);
  assert.deepEqual([r.pick, r.stats?.quotaOut, r.stats?.idleWithQuota], [[], 2, 0]);
  assert.equal(await pathIn(t.of(ISSUER), t.mine, "bot2"), "未使用/其他平台/额度用完", "bot2 空闲, 移出待命池, 名字不动");
  assert.equal((await t.of(ISSUER).workspace(t.mine)).agents.find((x) => x.id === "bot2")?.name, "写手");
  assert.equal(await pathIn(t.of(ISSUER), t.mine, "bot1"), "AIOA使用中/调度中", "bot1 在忙, 只标不移");
  const meta = t.gw.calls.meta;
  await agents(t.req(g, "GET", "/api/v1/ctx/agents?quota=1"));
  assert.equal(t.gw.calls.meta, meta, "已在 额度用完 下的不再发写请求");
});

test("#1158 P3 派活收到 402: 原样回 402, 记号让列表标额度用完 (约 1 小时后恢复) 并移出待命池", async () => {
  const t = await setup();
  await t.gw.seed(P3_GROUPS);
  t.gw.state.fail402 = true;
  const g = t.grant(["read", "dispatch"]);
  // 接过的 (#2061 派活要正规接入), 但不是桥接中的, 402 后照旧移出待命池
  Object.assign((t.req(g, "GET", "/") as unknown as { core: object }).core, { ctx: { store: storeWith({ grants: () => t.peers.map((x) => ({ ...x, kind: "local" as const })) }) } });
  await assert.rejects(dispatch(t.req(g, "POST", "/api/v1/ctx/dispatch", { gateway: t.mine, agentId: "bot2", text: "做 B" })), (e: unknown) => e instanceof ApiFail && e.status === 402);
  assert.equal(await pathIn(t.of(ISSUER), t.mine, "bot2"), "未使用/其他平台/额度用完");
  const r = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents")));
  const bot2 = r.agents.find((a) => a.agentId === "bot2")!;
  assert.equal(bot2.quotaOut, true, "不带额度查也标 (402 记号在内存)");
  assert.ok(Math.abs(bot2.quotaResetAt! - (Date.now() + 3_600_000)) < 60_000);
  assert.equal(r.agents.find((a) => a.agentId === "bot1")?.quotaOut, undefined);
});

// #1251 人员复用: 已接入且桥接空闲的再派到新议题, 令牌不变只改范围, 不移组改名不送接入说明; 在干活的 409; 列表行带桥接状态, 在跑算忙
function poolStore(list: CtxGrant[], last: Record<string, { seq: number; gid: string; state: string; at: number; done: number; reason: string }> = {}) {
  const calls = { update: 0, drop: [] as string[] };
  const store = {
    grants: () => list,
    update: (x: CtxGrant) => (calls.update++, list.splice(list.findIndex((g) => g.id === x.id), 1, x)),
    dropSessions: (gid: string) => calls.drop.push(gid),
    bridgeLatestMany: (ids: readonly string[]) => new Map(ids.flatMap((id) => (last[id] ? [[id, last[id]] as const] : []))),
  };
  return { store, calls };
}

test("#1251 复用空闲的已接入 Agent: 令牌与名字不变, 范围改到新议题, 清旧对话, 不发接入说明", async () => {
  const { bridgeCore } = await import("../src/ctx/dispatch");
  const t = await setup();
  const g = t.grant(["read", "dispatch"]);
  const core = (t.req(g, "GET", "/") as unknown as { core: Record<string, unknown> }).core;
  const old: CtxGrant = { ...t.grant(["read", "send"]), id: "ctx_r", name: "服务端-甲", kind: "cloud-user", scope: { kind: "room", channel: "1", topic: 5 }, delivered: 1, joined: 2, target: { gateway: t.mine, agentId: "bot2", accountId: "a2", projectId: "p_old" } };
  const { store, calls } = poolStore([old], { ctx_r: { seq: 9, gid: "ctx_r", state: "replied", at: 3, done: 4, reason: "" } });
  Object.assign(core, { ctx: { store: storeWith(store) } });
  const metaBefore = t.gw.calls.meta;
  const r = await bridgeCore(core as never, new URL("https://aioa.example.com"))({ grant: g, req: { gateway: t.mine, agentId: "bot2", room: "1", topic: 7, name: "别的职位-乙" } });
  assert.deepEqual([r.grant.id, r.grant.name, r.grant.scope, r.reused], ["ctx_r", "服务端-甲", { kind: "room", channel: "1", topic: 7 }, { from: 5 }]);
  assert.equal(r.grant.target?.projectId, undefined, "旧上游对话清掉, 下一次 @ 新开");
  assert.deepEqual([calls.update, calls.drop], [1, ["ctx_r"]]);
  assert.deepEqual([t.gw.sent.length, t.gw.calls.meta - metaBefore, r.placed], [0, 0, undefined], "不发接入说明, 不移组改名");
});

test("#1251 在干活的不复用也不再接 (409); 列表行带 bridge, 在跑算忙不进 pick", async () => {
  const { bridgeCore } = await import("../src/ctx/dispatch");
  const t = await setup();
  await t.gw.seed([{ id: "g_root_aioa", name: "AIOA使用中" }, { id: "g2", name: "调度中", parentId: "g_root_aioa" }]);
  const g = t.grant(["read", "dispatch"]);
  const core = (t.req(g, "GET", "/") as unknown as { core: Record<string, unknown> }).core;
  const busy: CtxGrant = { ...t.grant(["read", "send"]), id: "ctx_w", name: "服务端-甲", kind: "cloud-user", scope: { kind: "room", channel: "1", topic: 5 }, delivered: 1, joined: 2, workspace: true, target: { gateway: t.mine, agentId: "bot2" } };
  const { store } = poolStore([busy], { ctx_w: { seq: 9, gid: "ctx_w", state: "forwarded", at: Date.now(), done: 0, reason: "" } });
  Object.assign(core, { ctx: { store: storeWith(store) } });
  await assert.rejects(bridgeCore(core as never, new URL("https://aioa.example.com"))({ grant: g, req: { gateway: t.mine, agentId: "bot2", room: "1", topic: 7, name: "别的职位-乙" } }), (e: ApiFail) => e.status === 409 && /议题 #5/.test(e.message));
  const r = await read<CtxAgents>(await agents(t.req(g, "GET", "/api/v1/ctx/agents?pick=1")));
  const row = r.agents.find((a) => a.agentId === "bot2")!;
  assert.deepEqual([row.busy, row.busySource, row.bridge?.name, row.bridge?.topic, row.bridge?.state], [true, "bridge", "服务端-甲", 5, "working"]);
  assert.equal(r.pick?.some((a) => a.agentId === "bot2"), false);
  assert.equal(r.stats?.working, 1);
});
