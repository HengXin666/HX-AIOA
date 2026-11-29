import assert from "node:assert/strict";
import { test } from "node:test";
import { hub, OWNER, row } from "./sdk-fixture";
import { memSql } from "./sql";

const { CLOUD_AGENT_PLUGIN, parseCloudAgentAgentPatch, parseCloudAgentGateway, parseCloudAgentText, parseCloudAgentWorkspacePatch, parseManifest, isRisky } = await import("@hx-aioa/protocol");
const { CloudAgentService, matchReply } = await import("../src/cloud-agent/service");
const { cloudAgentPlugin } = await import("../src/cloud-agent/plugin");
const { normalizeQuotaReport } = await import("../src/cloud-agent/quota");
const { normalizeMessage } = await import("../src/cloud-agent/render");
const { ApiFail } = await import("../src/http");

const env = { TOKEN_SECRET: "s3cret" } as never;
const TOKEN = "cloud_token_123";
const BASE = "https://cloud.example.com";
const TABLE = "p_hengxin666_cloud_agent_gateway";
type Call = { method: string; path: string; auth: string | null; body?: any };
type Msg = { id: string; role: string; text: string; createdAt: number; jobStatus?: string };

/** 假远端: 只认 TOKEN; metadata 写入会改快照; 记下每次调用。 */
function fakeCloud() {
  const calls: Call[] = [];
  const ws = {
    updatedAtMs: 10,
    groups: [{ id: "g1", name: "工作", collapsed: false }, { id: "g2", name: "生活", collapsed: true }] as any[],
    bots: [
      { id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1", activeSessionId: "p1", activityBusy: true, pinned: true, platformId: "vendor-x" },
      { id: "bot2", name: "写手", groupId: "g2", activeAccountId: "a2" },
    ] as any[],
    accounts: { a1: { id: "a1", displayName: "主账号", handle: "me@example.com", status: "online", platformId: "vendor-x" }, a2: { id: "a2", handle: "two@example.com" } },
  };
  const messages: Msg[] = [
    { id: "m1", role: "user", text: "上一个问题", createdAt: 1 },
    { id: "m2", role: "assistant", text: "上一个回答", createdAt: 2 },
  ];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const auth = new Headers(init?.headers).get("Authorization");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const path = u.pathname.replace("/api/v1", "");
    calls.push({ method, path: path + u.search, auth, body });
    if (path === "/health") return Response.json({ ok: true, version: "1.0.0" });
    if (auth !== `Bearer ${TOKEN}`) return Response.json({ ok: false, error: { message: "令牌无效" } }, { status: 401 });
    const k = `${method} ${path}`;
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "POST /workspace/metadata") {
      ws.groups = body.groups;
      for (const b of body.bots) {
        const bot = ws.bots.find((x) => (ws.accounts as any)[x.activeAccountId]?.handle === b.matchHandle);
        if (bot) Object.assign(bot, { name: b.name, groupId: b.groupId, ...(b.pinned !== undefined ? { pinned: b.pinned } : {}) });
      }
      return Response.json({ ok: true });
    }
    if (k === "GET /quota") return Response.json({ ok: true, quotas: [{ accountId: "a1", quota: { dailyUsed: 10, dailyLimit: 100 } }, { error: { message: "暂无额度" } }] });
    if (k === "GET /accounts/a1/projects/p1/messages" || k === "GET /bots/bot1/messages") return Response.json({ ok: true, messages });
    if (k === "POST /bots/bot1/messages") {
      messages.push({ id: "m3", role: "user", text: body.text, createdAt: 3 });
      return Response.json({ ok: true, accepted: true, accountId: "a1", projectId: "p1", messageId: "m3" });
    }
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { calls, ws, messages, fetch: fetch as typeof globalThis.fetch };
}

async function setup() {
  const cloud = fakeCloud();
  const sql = memSql();
  const s = new CloudAgentService(env, sql, TABLE, cloud.fetch);
  const g = await s.add({ name: "VPS", base: BASE, token: TOKEN }, 1);
  cloud.calls.length = 0;
  return { cloud, sql, s, id: g.id };
}
const status = (n: number) => (e: unknown) => e instanceof ApiFail && e.status === n;

test("清单要点: 服务端插件, 无 Agent, net:* 高危; 代码随部署声明 net:*", () => {
  const m = parseManifest({ id: CLOUD_AGENT_PLUGIN, name: "云 Agent 网关", summary: "s", version: "2.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "云 Agent 网关" }, api: "2", server: true, engines: { aioa: "^2" }, clients: ["*"], permissions: ["net:*"] });
  if (typeof m === "string") assert.fail(m);
  assert.equal(m.agent, undefined);
  assert.ok((m.permissions ?? []).some(isRisky));
  assert.deepEqual(cloudAgentPlugin.manifest?.permissions, ["net:*"]);
  assert.equal(cloudAgentPlugin.scope, "owner");
});

test("参数: https 与路径前缀, pinned 必须布尔, projectId 校验, 批量与单个同一套上限", () => {
  assert.deepEqual(parseCloudAgentGateway({ name: " A ", base: `${BASE}/`, token: TOKEN }), { name: "A", base: BASE, token: TOKEN });
  assert.equal((parseCloudAgentGateway({ name: "A", base: `${BASE}/gw/`, token: TOKEN }) as any).base, `${BASE}/gw`);
  assert.equal(typeof parseCloudAgentGateway({ name: "A", base: "http://cloud.example.com", token: TOKEN }), "string");
  assert.equal(typeof parseCloudAgentGateway({ name: "A", base: "http://127.0.0.1:9000", token: TOKEN }), "object");
  assert.equal(typeof parseCloudAgentGateway({ name: "A", base: "https://u:p@x.com", token: TOKEN }), "string");
  assert.equal(typeof parseCloudAgentAgentPatch({ pinned: "no" }), "string");
  assert.deepEqual(parseCloudAgentAgentPatch({ name: "新名", groupId: "g1", pinned: false }), { name: "新名", groupId: "g1", pinned: false });
  assert.equal(typeof parseCloudAgentAgentPatch({}), "string");
  assert.equal(typeof parseCloudAgentWorkspacePatch({ agents: [{ id: "bot1", name: "x".repeat(81) }] }), "string");
  assert.equal(typeof parseCloudAgentWorkspacePatch({ agents: [{ id: "bot1", groupId: "a/b" }] }), "string");
  assert.equal(typeof parseCloudAgentWorkspacePatch({ groups: [] }), "string");
  assert.deepEqual(parseCloudAgentText({ text: "hi", projectId: "p1" }), { text: "hi", projectId: "p1" });
  assert.equal(typeof parseCloudAgentText({ text: "hi", projectId: "../x" }), "string");
});

test("接入: 验证令牌, 加密落进 ctx.table 的表; 列表默认不打远端, ?health 才探测", async () => {
  const cloud = fakeCloud();
  const sql = memSql();
  const s = new CloudAgentService(env, sql, TABLE, cloud.fetch);
  await assert.rejects(s.add({ name: "坏", base: BASE, token: "wrong" }), status(401));
  const g = await s.add({ name: "VPS", base: BASE, token: TOKEN }, 1);
  assert.equal(g.health?.version, "1.0.0");
  const stored = sql.exec<{ token: string }>(`SELECT token FROM ${TABLE}`).toArray()[0]?.token ?? "";
  assert.ok(stored && !stored.includes(TOKEN));
  cloud.calls.length = 0;
  const list = await s.list();
  assert.equal(cloud.calls.length, 0);
  assert.equal(list[0]?.health, undefined);
  const probed = await s.list(true);
  assert.equal(probed[0]?.health?.version, "1.0.0");
  assert.ok(!JSON.stringify(probed).includes(TOKEN));
  for (let i = 1; i < 20; i++) sql.exec(`INSERT INTO ${TABLE} (id, name, base, token, at) VALUES (?, 'x', ?, 't', 1)`, `fill${i}aaaa`, BASE);
  await assert.rejects(s.add({ name: "多", base: BASE, token: TOKEN }), status(400));
  assert.equal(s.purge(), 20);
});

test("工作区: 去掉平台字段, 带 pinned; 改分组 / Agent 只打两次远端, 保留 collapsed 与 pinned", async () => {
  const { cloud, s, id } = await setup();
  const ws = await s.workspace(id);
  assert.ok(!JSON.stringify(ws).includes("vendor-x"));
  assert.equal(ws.agents[0]?.pinned, true);
  assert.equal(ws.agents[0]?.status, "busy");
  cloud.calls.length = 0;
  const g = await s.addGroup(id, "新组");
  assert.deepEqual(cloud.calls.map((c) => `${c.method} ${c.path}`), ["GET /workspace", "POST /workspace/metadata"]);
  const meta = cloud.calls[1]!.body;
  assert.equal(meta.groups.find((x: any) => x.id === "g1").collapsed, false);
  assert.equal(meta.bots.find((b: any) => b.matchHandle === "me@example.com").pinned, true);
  await assert.rejects(s.addGroup(id, "工作"), status(409));
  await assert.rejects(s.renameGroup(id, "g2", "工作"), status(409));
  await s.renameGroup(id, "g2", "生活改名");
  assert.equal(cloud.ws.groups.find((x) => x.id === "g2").name, "生活改名");
  await assert.rejects(s.removeGroup(id, "g1"), status(409));
  const moved = await s.patchAgent(id, "bot1", { name: "新助理", groupId: g.id });
  assert.equal(moved.groupId, g.id);
  assert.equal(moved.pinned, true);
  await s.removeGroup(id, "g1");
  assert.ok(!cloud.ws.groups.some((x) => x.id === "g1"));
  await assert.rejects(s.removeGroup(id, "nope"), status(404));
  await assert.rejects(s.patchAgent(id, "bot1", { groupId: "nope" }), status(409));
  await assert.rejects(s.updateWorkspace(id, { groups: [{ id: "g2", name: "生活" }] }), status(409));
});

test("消息: 给了会话直接取那个会话, 否则取 Agent 当前消息; 都只打一次远端, 不先拉工作区", async () => {
  const { cloud, s, id } = await setup();
  await s.messages(id, "bot1", { accountId: "a1", projectId: "p1" }, 500);
  await s.messages(id, "bot1");
  assert.deepEqual(cloud.calls.map((c) => c.path), ["/accounts/a1/projects/p1/messages?limit=200", "/bots/bot1/messages?limit=50"]);
});

test("对话: 发送只等受理并带回 messageId; 回复按 messageId 精确匹配, 不认别的回复", async () => {
  const { cloud, s, id } = await setup();
  const sent = await s.send(id, "bot1", "在吗");
  assert.deepEqual(sent, { accepted: true, agentId: "bot1", messageId: "m3", accountId: "a1", projectId: "p1" });
  const scope = { accountId: sent.accountId, projectId: sent.projectId };
  const waiting = await s.reply(id, "bot1", "m3", scope);
  assert.deepEqual(waiting, { messageId: "m3", pending: true }, "上一条的回答 m2 不能当成这次的回复");
  cloud.messages.push({ id: "m4", role: "assistant", text: "收到", createdAt: 4, jobStatus: "running" });
  const running = await s.reply(id, "bot1", "m3", scope);
  assert.equal(running.pending, true);
  assert.equal(running.reply?.id, "m4");
  cloud.messages[cloud.messages.length - 1]!.jobStatus = "completed";
  const done = await s.reply(id, "bot1", "m3", scope);
  assert.equal(done.pending, false);
  assert.equal(done.reply?.text, "收到");
  assert.equal((await s.reply(id, "bot1", "m4", scope)).reply?.id, "m4", "messageId 本身是回复时直接用它");
  assert.equal((await s.reply(id, "bot1", "nope", scope)).pending, true);
  const msgs = [{ id: "u1", role: "user" }, { id: "u2", role: "user" }, { id: "a1", role: "assistant" }].map((m, i) => normalizeMessage({ ...m, text: "t", createdAt: i + 1 }));
  assert.equal(matchReply(msgs, "u1"), undefined, "中间隔着别的用户消息就不算");
  assert.ok(cloud.calls.every((c) => !c.path.startsWith("/events")));
});

test("额度与渲染: 失败账号保留, ratio 换成百分比, 工具摘要截断", () => {
  const report = normalizeQuotaReport({ quotas: [{ accountId: "a1", name: "主", quota: { dailyUsed: 10, dailyLimit: 100, usageRatio: 0.42 } }, { error: { message: "暂无额度" } }] });
  assert.equal(report.accounts.length, 2);
  assert.equal(report.accounts[0]?.name, "主");
  assert.equal(report.accounts[0]?.meters.find((m) => m.unit === "percent")?.percent, 42);
  assert.equal(report.accounts[1]?.error, "暂无额度");
  const msg = normalizeMessage({ id: "m", role: "assistant", text: "完成", createdAt: 1, toolCalls: [{ name: "search", status: "running", result: "x".repeat(5000) }], jobStatus: "working", error: "坏了" });
  assert.deepEqual(msg.blocks.map((b) => b.type), ["markdown", "tool", "status", "error"]);
  assert.equal((msg.blocks[1] as { summary: string }).summary.length, 200);
  assert.ok(msg.html?.includes("search"));
});

/** 经宿主装配的路由: 门控, 参数校验, 出网走 ctx.fetch。 */
function hosted(enabled: boolean) {
  const h = hub({ [CLOUD_AGENT_PLUGIN]: cloudAgentPlugin }, [row(CLOUD_AGENT_PLUGIN, { permissions: ["net:*"] })], enabled ? { [OWNER]: [CLOUD_AGENT_PLUGIN] } : {});
  const routes = h.host.routesOf(CLOUD_AGENT_PLUGIN);
  const call = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`https://aioa.test${path}`);
    for (const r of routes) {
      const m = r.method === method ? r.re.exec(url.pathname) : null;
      if (!m) continue;
      const req = new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return r.handler({ req, url, params: m.slice(1), who: { owner: true } as never, core: h.core as never });
    }
    throw new Error(`没有路由 ${method} ${path}`);
  };
  return { ...h, routes, call };
}

test("宿主: 没启用整组 404 且不建服务; 只给主人; 没有事件流与长等的对话接口", async () => {
  const off = hosted(false);
  const res = await off.call("GET", "/api/v1/cloud-agent/gateways");
  assert.equal(res.status, 404);
  assert.equal((off.host as any).svc.size, 0);
  assert.ok(off.routes.every((r) => r.need === "owner"));
  assert.ok(off.routes.every((r) => !/\/(events|chat)$/.test(r.path)));
});

test("宿主: 启用后路由参数全部校验, 不合法 400 且不打远端; 出网经 ctx.fetch, 表名加前缀", async () => {
  const cloud = fakeCloud();
  const real = globalThis.fetch;
  globalThis.fetch = cloud.fetch;
  try {
    const on = hosted(true);
    const add = await on.call("POST", "/api/v1/cloud-agent/gateways", { name: "VPS", base: BASE, token: TOKEN });
    const { id } = (await add.json()) as { id: string };
    const n = cloud.calls.length;
    for (const p of [`/gateways/BAD/agents/bot1`, `/gateways/${id}/agents/a%2Fb`, `/gateways/${id}/agents/%E0`, `/gateways/${id}/agents/bot1/reply`, `/gateways/${id}/agents/bot1/messages?accountId=a1`]) {
      await assert.rejects(on.call("GET", `/api/v1/cloud-agent${p}`), status(400), p);
    }
    assert.equal(cloud.calls.length, n);
    const agent = await on.call("GET", `/api/v1/cloud-agent/gateways/${id}/agents/bot1`);
    assert.equal(((await agent.json()) as { name: string }).name, "助理");
    const sent = (await (await on.call("POST", `/api/v1/cloud-agent/gateways/${id}/agents/bot1/messages?watch=1`, { text: "在吗" })).json()) as { messageId: string; watch?: string };
    assert.equal(sent.messageId, "m3");
    assert.ok(sent.watch, "?watch=1 登记盯回复");
    const quiet = (await (await on.call("POST", `/api/v1/cloud-agent/gateways/${id}/agents/bot1/messages`, { text: "不用盯" })).json()) as { watch?: string };
    assert.equal(quiet.watch, undefined, "默认不盯 (后台提醒是开关)");
    const direct = (await (await on.call("GET", `/api/v1/cloud-agent/gateways/${id}/direct`)).json()) as { events: string; token: string };
    assert.equal(direct.token, TOKEN, "主人拿到令牌直连事件流");
    assert.equal(direct.events, `${BASE}/api/v1/events`);
    const ws = (await (await on.call("GET", "/api/v1/cloud-agent/watches")).json()) as { watches: { id: string; agentName?: string }[] };
    assert.deepEqual(ws.watches.map((w) => w.id), [sent.watch]);
    assert.equal(ws.watches[0]!.agentName, "助理");
    const reply = await on.call("GET", `/api/v1/cloud-agent/gateways/${id}/agents/bot1/reply?messageId=m3&accountId=a1&projectId=p1`);
    assert.equal(((await reply.json()) as { pending: boolean }).pending, true);
    assert.equal((on.host as any).ctx(CLOUD_AGENT_PLUGIN).table("gateway"), TABLE);
    // 一条接入 + 一条在盯的消息
    assert.equal(await cloudAgentPlugin.purge!(on.host.get(CLOUD_AGENT_PLUGIN), {} as never), 2);
  } finally {
    globalThis.fetch = real;
  }
});

test("实时提醒: 发出去的消息由闹钟按退避盯着, 回完往插件群推一条, 超时与连续出错提醒后放弃", async () => {
  const { WatchStore, watch, fire, TIMER_WATCH } = await import("../src/cloud-agent/watch");
  const { CLOUD_AGENT_WATCH_MAX_MS } = await import("@hx-aioa/protocol");
  const { cloud, sql, s, id } = await setup();
  const store = new WatchStore(sql, "p_w");
  const alarms: Record<string, number | undefined> = {};
  const posted: { text: string; channel?: string; action: string }[] = [];
  const core = {
    chats: { chat: () => null, patchChat: () => undefined },
    pipeline: { fromInput: async (input: any, _o: unknown, route: any) => void posted.push({ text: JSON.stringify(input.data), channel: input.channel, action: route.action }) },
  };
  const ctx = { core: () => core, timers: { set: async (n: string, at: number) => void (alarms[n] = at), clear: async (n: string) => void delete alarms[n] } } as never;
  const sent = await s.send(id, "bot1", "这次的问题");
  const wid = await watch(store, ctx, { gateway: id, agentId: "bot1", agentName: "助理", messageId: sent.messageId!, accountId: "a1", projectId: "p1", text: "这次的问题" }, 1000);
  assert.ok(wid);
  assert.equal(alarms[TIMER_WATCH], 1000 + 10_000, "第一次 10 秒后查");
  await fire(s, store, ctx, 11_000);
  assert.equal(posted.length, 0, "还没回: 不提醒");
  assert.equal(alarms[TIMER_WATCH], 11_000 + 20_000, "退避到 20 秒");
  cloud.messages.push({ id: "m4", role: "assistant", text: "这次的回答", createdAt: 4 });
  await fire(s, store, ctx, 31_000);
  assert.equal(posted.length, 1);
  assert.equal(posted[0]!.action, "push", "回完要响");
  assert.match(posted[0]!.text, /助理.*这次的回答/s);
  assert.equal(posted[0]!.channel, "plugin-hengxin666.cloud-agent");
  assert.equal(store.list().length, 0);
  assert.equal(alarms[TIMER_WATCH], undefined, "没有在盯的就清掉闹钟");
  // 超时
  await watch(store, ctx, { gateway: id, agentId: "bot1", messageId: "m-none", text: "等不到" }, 0);
  await fire(s, store, ctx, CLOUD_AGENT_WATCH_MAX_MS + 1);
  assert.match(posted.at(-1)!.text, /超过 30 分钟/);
  assert.equal(posted.at(-1)!.action, "silent");
  // 连续出错
  await watch(store, ctx, { gateway: "nope00000000", agentId: "bot1", messageId: "m3", text: "坏接入" }, 0);
  for (let i = 1; i <= 5; i++) await fire(s, store, ctx, i * 120_000);
  assert.match(posted.at(-1)!.text, /连续 5 次/);
  assert.equal(store.list().length, 0);
});
