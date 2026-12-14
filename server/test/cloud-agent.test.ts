import assert from "node:assert/strict";
import { test } from "node:test";
import { hub, OWNER, row } from "./sdk-fixture";
import { memSql } from "./sql";

// Workers 才有 timingSafeEqual, 测试里补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

const { CLOUD_AGENT_PLUGIN, parseCloudAgentAgentPatch, parseCloudAgentGateway, parseCloudAgentNotify, parseCloudAgentText, parseCloudAgentWorkspacePatch, parseManifest, isRisky } = await import("@hx-aioa/protocol");
const { CloudAgentService, matchReply } = await import("../src/cloud-agent/service");
const { cloudAgentPlugin } = await import("../src/cloud-agent/plugin");
const { handleCloudAgentHook } = await import("../src/cloud-agent/webhook");
const { hmac } = await import("../src/auth");
const { normalizeQuotaReport } = await import("../src/cloud-agent/quota");
const { normalizeMessage } = await import("../src/cloud-agent/render");
const { ApiFail } = await import("../src/http");

const env = { TOKEN_SECRET: "s3cret" } as never;
const TOKEN = "cloud_token_123";
const BASE = "https://cloud.example.com";
const AIOA = "https://aioa.example.com";
const TABLE = "p_hengxin666_cloud_agent_gateway";
const SENT = "p_hengxin666_cloud_agent_sent";
const DELIVERY = "p_hengxin666_cloud_agent_delivery";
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
  const hooks: { id: string; url: string; events: string[]; secret: string; createdAt?: number }[] = [];
  let hookSeq = 0;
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
    if (k === "GET /webhooks") return Response.json({ ok: true, webhooks: hooks.map(({ secret: _secret, ...h }) => h) });
    if (k === "POST /webhooks") {
      hookSeq += 1;
      const hook = { id: `wh_${hookSeq}`, url: String(body?.url ?? ""), events: Array.isArray(body?.events) ? body.events : [], secret: `hook_secret_${hookSeq}`, createdAt: 1 };
      hooks.push(hook);
      return Response.json({ ok: true, ...hook });
    }
    if (method === "PATCH" && path.startsWith("/webhooks/")) {
      const hook = hooks.find((h) => h.id === path.slice("/webhooks/".length));
      if (!hook) return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
      if (body?.rotateSecret === true) {
        hookSeq += 1;
        hook.secret = `hook_secret_${hookSeq}`;
      }
      return Response.json({ ok: true, id: hook.id, url: hook.url, events: hook.events, secret: hook.secret });
    }
    if (method === "DELETE" && path.startsWith("/webhooks/")) {
      const at = hooks.findIndex((h) => h.id === path.slice("/webhooks/".length));
      if (at >= 0) hooks.splice(at, 1);
      return Response.json({ ok: true });
    }
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "POST /workspace/metadata") {
      ws.groups = body.groups;
      for (const b of body.bots) {
        const bot = ws.bots.find((x) => (ws.accounts as any)[x.activeAccountId]?.handle === b.matchHandle);
        if (bot) Object.assign(bot, { name: b.name, groupId: b.groupId, ...(b.pinned !== undefined ? { pinned: b.pinned } : {}) });
      }
      return Response.json({ ok: true });
    }
    if (k === "GET /accounts") return Response.json({ ok: true, accounts: [{ id: "a1", handle: "me@example.com", displayName: "主账号", status: "online", botId: "bot1" }, { id: "a3", handle: "new@example.com", status: "offline" }] });
    if (k === "GET /accounts/a1/quota") return Response.json({ ok: true, accountId: "a1", quota: { dailyUsed: 30, dailyLimit: 100 } });
    if (k === "GET /accounts/a1/proxy") return Response.json({ ok: true, proxy: { mode: "socks5", host: "10.0.0.1", port: 1080 } });
    if (k === "POST /accounts/a1/proxy/rotate") return Response.json({ ok: true, proxy: { mode: "http", host: "10.0.0.2", port: 8080 }, probed: 4, removed: 1 });
    if (k === "GET /accounts/a1/projects")
      return Response.json({ ok: true, projects: [{ id: "p2", kind: "project", title: "B", status: "Working", activityMs: 2000 }, { id: "p1", kind: "main", title: null, activityAt: "2026-11-28T00:00:00Z" }] });
    if (k === "DELETE /accounts/a1/projects/p2") return Response.json({ ok: true, deleted: true });
    if (k === "POST /accounts/a1/watch") return Response.json({ ok: true, watching: true, projectId: body?.projectId ?? "p2" });
    if (k === "POST /accounts/a1/projects") return Response.json({ ok: true, project: { id: "p7", title: body?.title ?? null, kind: "project" } });
    if (k === "GET /quota") return Response.json({ ok: true, quotas: [{ accountId: "a1", quota: { dailyUsed: 10, dailyLimit: 100 } }, { error: { message: "暂无额度" } }] });
    if (k === "GET /accounts/a1/projects/p1/messages" || k === "GET /bots/bot1/messages") return Response.json({ ok: true, messages });
    if (k === "POST /bots/bot1/messages") {
      messages.push({ id: "m3", role: "user", text: body.text, createdAt: 3 });
      return Response.json({ ok: true, accepted: true, accountId: "a1", projectId: "p1", messageId: "m3" });
    }
    if (k === "POST /accounts/a1/projects/p1/messages") {
      messages.push({ id: "m9", role: "user", text: body.text, createdAt: 9 });
      return Response.json({ ok: true, accepted: true, messageId: "m9" });
    }
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { calls, ws, messages, hooks, fetch: fetch as typeof globalThis.fetch };
}

async function setup() {
  const cloud = fakeCloud();
  const sql = memSql();
  const s = new CloudAgentService(env, sql, TABLE, cloud.fetch, SENT, DELIVERY, OWNER);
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
  assert.equal((cloudAgentPlugin as { scope?: unknown }).scope, undefined, "#200 起按账号独享, 没有部署级 scope");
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
  assert.deepEqual(parseCloudAgentNotify({ enabled: true }), { enabled: true });
  assert.equal(typeof parseCloudAgentNotify({ enabled: "yes" }), "string");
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

test("额度: Hark 的 billing summary 今日与周期各带自己的重置时间 (#688)", () => {
  const day = "2026-12-15T00:00:00.000Z";
  const report = normalizeQuotaReport({ accountId: "h1", platform: "hark", quota: { plan: { name: "Pro" }, meters: { harkTokens: { dailyUsed: 280, dailyLimit: 1000, dailyResetsAt: day, poolUsed: 6000, poolLimit: 10000, poolResetsAt: 1798675200 } } } });
  const [daily, pool] = report.accounts[0]!.meters;
  assert.deepEqual([daily?.id, daily?.percent, daily?.resetAt], ["daily", 28, Date.parse(day)]);
  assert.deepEqual([pool?.id, pool?.percent, pool?.resetAt], ["pool", 60, 1798675200 * 1000]);
  const flat = normalizeQuotaReport({ accountId: "x", quota: { used: 1, limit: 4, resetAt: 1000 } }).accounts[0]!.meters[0];
  assert.equal(flat?.resetAt, 1000 * 1000, "没有自己的重置字段时退回同层通用字段");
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
  const done = normalizeMessage({ id: "d", role: "assistant", text: "好", createdAt: 1, jobStatus: "completed" });
  assert.deepEqual(done.blocks.map((b) => b.type), ["markdown"], "正常完成不成块, 气泡里不出 completed");
  assert.equal(done.html, undefined);
  const bad = normalizeMessage({ id: "f", role: "assistant", text: "", createdAt: 1, jobStatus: "failed" });
  assert.deepEqual(bad.blocks, [{ type: "status", state: "failed", text: "失败" }]);
});

/** 经宿主装配的路由: 门控, 参数校验, 出网走 ctx.fetch。 */
function hosted(enabled: boolean, also: string[] = []) {
  const on = enabled ? { [OWNER]: [CLOUD_AGENT_PLUGIN], ...Object.fromEntries(also.map((u) => [u, [CLOUD_AGENT_PLUGIN]])) } : {};
  const h = hub({ [CLOUD_AGENT_PLUGIN]: cloudAgentPlugin }, [row(CLOUD_AGENT_PLUGIN, { permissions: ["net:*"] })], on);
  const routes = h.host.routesOf(CLOUD_AGENT_PLUGIN);
  const call = async (method: string, path: string, body?: unknown, who: unknown = { owner: true }) => {
    const url = new URL(`https://aioa.test${path}`);
    for (const r of routes) {
      const m = r.method === method ? r.re.exec(url.pathname) : null;
      if (!m) continue;
      const req = new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return r.handler({ req, url, params: m.slice(1), who: who as never, core: h.core as never });
    }
    throw new Error(`没有路由 ${method} ${path}`);
  };
  return { ...h, routes, call };
}

test("宿主: 没启用整组 404 且不建服务; 没有事件流与长等的对话接口", async () => {
  const off = hosted(false);
  const res = await off.call("GET", "/api/v1/cloud-agent/gateways");
  assert.equal(res.status, 404);
  assert.equal((off.host as any).svc.size, 0);
  assert.ok(off.routes.every((r) => !/\/(events|chat)$/.test(r.path)));
});

test("按账号独享 (#200): 子号自己启用后配自己的接入, 看不到主人的; 没启用的子号 404; key 即使带全部权限也 403", async () => {
  const { SCOPES } = await import("@hx-aioa/protocol");
  const cloud = fakeCloud();
  const real = globalThis.fetch;
  globalThis.fetch = cloud.fetch;
  try {
    const on = hosted(true, ["u2"]);
    const member = (id: string) => ({ owner: false, key: { id: `k-${id}`, userId: id, scopes: [...SCOPES], channels: [] }, member: { user: { id, role: "member" } } });
    const list = async (who: unknown) => ((await (await on.call("GET", "/api/v1/cloud-agent/gateways", undefined, who)).json()) as { gateways: { id: string }[] }).gateways.map((g) => g.id);
    const mine = (await (await on.call("POST", "/api/v1/cloud-agent/gateways", { name: "主人的", base: BASE, token: TOKEN })).json()) as { id: string };
    const theirs = (await (await on.call("POST", "/api/v1/cloud-agent/gateways", { name: "u2 的", base: BASE, token: TOKEN }, member("u2"))).json()) as { id: string };
    assert.deepEqual(await list({ owner: true }), [mine.id]);
    assert.deepEqual(await list(member("u2")), [theirs.id], "子号只看到自己的");
    await assert.rejects(on.call("GET", `/api/v1/cloud-agent/gateways/${mine.id}/direct`, undefined, member("u2")), status(404), "拿不到主人接入的令牌");
    assert.equal((await on.call("GET", "/api/v1/cloud-agent/gateways", undefined, member("u3"))).status, 404, "没启用的子号");
    const key = { owner: false, key: { id: "k-agent", userId: "owner", scopes: [...SCOPES], channels: [] } };
    assert.equal((await on.call("GET", "/api/v1/cloud-agent/gateways", undefined, key)).status, 403, "key 不能管接入");
    assert.equal(await cloudAgentPlugin.purge!(on.host.get(CLOUD_AGENT_PLUGIN), "u2", {} as never), 1, "清除只清自己的");
    assert.deepEqual(await list({ owner: true }), [mine.id]);
  } finally {
    globalThis.fetch = real;
  }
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
    assert.equal(sent.watch, undefined, "不再登记本机盯回复");
    const gateways = (await (await on.call("GET", "/api/v1/cloud-agent/gateways")).json()) as { gateways: { notify?: { enabled: boolean; id?: string } }[] };
    assert.equal(gateways.gateways[0]?.notify?.enabled, true, "?watch=1 自动打开后台提醒");
    assert.ok(gateways.gateways[0]?.notify?.id);
    assert.ok(!JSON.stringify(gateways).includes("hook_secret"));
    const quiet = (await (await on.call("POST", `/api/v1/cloud-agent/gateways/${id}/agents/bot1/messages`, { text: "不用盯" })).json()) as { messageId?: string };
    assert.equal(quiet.messageId, "m3");
    const direct = (await (await on.call("GET", `/api/v1/cloud-agent/gateways/${id}/direct`)).json()) as { events: string; token: string };
    assert.equal(direct.token, TOKEN, "主人拿到令牌直连事件流");
    assert.equal(direct.events, `${BASE}/api/v1/events`);
    const ws = (await (await on.call("GET", "/api/v1/cloud-agent/watches")).json()) as { watches: unknown[] };
    assert.deepEqual(ws.watches, [], "旧盯回复接口返回空");
    const reply = await on.call("GET", `/api/v1/cloud-agent/gateways/${id}/agents/bot1/reply?messageId=m3&accountId=a1&projectId=p1`);
    assert.equal(((await reply.json()) as { pending: boolean }).pending, true);
    assert.equal((on.host as any).ctx(CLOUD_AGENT_PLUGIN).table("gateway"), TABLE);
    // 一条接入 + 一条发送记录 (两次假发送返回同一个 messageId, 按主键合成一条)
    assert.equal(await cloudAgentPlugin.purge!(on.host.get(CLOUD_AGENT_PLUGIN), OWNER, {} as never), 2);
  } finally {
    globalThis.fetch = real;
  }
});

test("发送登记: notify 开启时 Agent 与项目消息都记进 sent", async () => {
  const { s, id } = await setup();
  await s.setNotify(id, true, AIOA, 1000);
  const one = await s.send(id, "bot1", "在吗");
  assert.equal(s.sentOf(id, one.messageId!)?.text, "在吗");
  const two = await s.sendToProject(id, "a1", "p1", "项目里");
  assert.equal(s.sentOf(id, two.messageId!)?.account_id, "a1");
  assert.equal(s.sentOf(id, two.messageId!)?.project_id, "p1");
  assert.equal(s.sentOf(id, two.messageId!)?.text, "项目里");
});

test("后台提醒: 开启时注册 webhook 并加密保存 secret, 同 url 没 secret 时轮换复用, 关闭时注销", async () => {
  const { cloud, sql, s, id } = await setup();
  const target = `${AIOA}/api/v1/cloud-agent/hook/${id}`;
  const on = await s.setNotify(id, true, AIOA, 1000);
  assert.deepEqual(on, { enabled: true, id: "wh_1" });
  const created = cloud.calls.find((c) => c.method === "POST" && c.path === "/webhooks");
  assert.deepEqual(created?.body, { url: target, events: ["message.completed"] });
  const stored = sql.exec<{ hook_secret: string; hook_id: string; notify: number }>(`SELECT hook_secret, hook_id, notify FROM ${TABLE} WHERE id = ?`, id).one();
  assert.equal(stored.hook_id, "wh_1");
  assert.equal(stored.notify, 1);
  assert.ok(stored.hook_secret && !stored.hook_secret.includes("hook_secret_1"), "secret 加密落库");
  const list = await s.list();
  assert.equal(list[0]?.notify?.enabled, true);
  assert.equal(list[0]?.notify?.id, "wh_1");
  assert.ok(!JSON.stringify(list).includes("hook_secret"));
  // 本地没有 secret 时, 同 url 的回调复用并让云端轮换
  sql.exec(`UPDATE ${TABLE} SET notify = 0, hook_id = NULL, hook_secret = NULL, hook_url = NULL WHERE id = ?`, id);
  cloud.calls.length = 0;
  const again = await s.setNotify(id, true, AIOA, 2000);
  assert.equal(again.id, "wh_1");
  assert.deepEqual(cloud.calls.find((c) => c.method === "PATCH" && c.path === "/webhooks/wh_1")?.body, { rotateSecret: true });
  assert.equal(cloud.hooks.length, 1, "复用同 url, 不新建");
  // 关闭: 先注销再清本地
  cloud.calls.length = 0;
  const off = await s.setNotify(id, false, undefined, 3000);
  assert.equal(off.enabled, false);
  assert.equal(cloud.calls.find((c) => c.method === "DELETE")?.path, "/webhooks/wh_1");
  const cleared = sql.exec<{ hook_id: string | null; notify: number }>(`SELECT hook_id, notify FROM ${TABLE} WHERE id = ?`, id).one();
  assert.equal(cleared.hook_id, null);
  assert.equal(cleared.notify, 0);
  assert.deepEqual(cloud.hooks, []);
});

test("回调: 验签与时间戳, 按 delivery 去重, 取回复并推送, error 文案, 未知 replyTo 忽略", async () => {
  const { cloud, s, id } = await setup();
  await s.setNotify(id, true, AIOA, 1000);
  const hook = cloud.hooks[0]!;
  const sent = await s.send(id, "bot1", "在吗");
  assert.equal(s.sentOf(id, sent.messageId!)?.text, "在吗");
  cloud.messages.push({ id: "m4", role: "assistant", text: "收到了", createdAt: 4 });
  const posted: { text: string; channel?: string; action: string }[] = [];
  const core = {
    chats: { chat: () => null, patchChat: () => undefined },
    pipeline: { fromInput: async (input: any, _o: unknown, route: any) => void posted.push({ text: JSON.stringify(input.data), channel: input.channel, action: route.action }) },
    users: { ownerId: () => OWNER },
    l2a: { on: () => true, get: () => ({ ownerOf: () => OWNER, of: () => s }) },
  };
  const make = async (body: unknown, delivery: string, opts: { ts?: number; secret?: string; hookId?: string; sig?: string } = {}) => {
    const raw = JSON.stringify(body);
    const ts = opts.ts ?? Math.floor(Date.now() / 1000);
    const sig = opts.sig ?? "sha256=" + (await hmac(opts.secret ?? hook.secret, `${ts}.${raw}`));
    return new Request(`${AIOA}/api/v1/cloud-agent/hook/${id}`, {
      method: "POST",
      headers: { "X-Webhook-Id": opts.hookId ?? hook.id, "X-Webhook-Timestamp": String(ts), "X-Webhook-Signature": sig, "X-Webhook-Delivery": delivery },
      body: raw,
    });
  };
  const body = { id: "evt_1", type: "message.completed", createdAt: 1, botId: "bot1", accountId: "a1", projectId: "p1", messageId: "m4", replyTo: "m3", status: "done", error: null, preview: "预览", toolCalls: 0 };
  await assert.rejects(handleCloudAgentHook(core as never, await make(body, "d1", { sig: "sha256=deadbeef" }), id), status(401));
  await assert.rejects(handleCloudAgentHook(core as never, await make(body, "d1", { ts: Math.floor(Date.now() / 1000) - 301 }), id), status(401));
  await assert.rejects(handleCloudAgentHook(core as never, await make(body, "d1", { hookId: "wh_x" }), id), status(401));
  assert.equal((await handleCloudAgentHook(core as never, await make(body, "d1"), id)).status, 200);
  assert.equal(posted.length, 1);
  assert.match(posted[0]!.text, /收到了/);
  assert.equal(posted[0]!.channel, "plugin-hengxin666.cloud-agent");
  assert.equal(posted[0]!.action, "push");
  // 同一 delivery 重投不重复推送
  assert.equal((await handleCloudAgentHook(core as never, await make(body, "d1"), id)).status, 200);
  assert.equal(posted.length, 1);
  // 未知 replyTo 忽略, 不推送
  assert.equal((await handleCloudAgentHook(core as never, await make({ ...body, id: "evt_2", replyTo: "m-none" }, "d2"), id)).status, 200);
  assert.equal(posted.length, 1);
  // 失败也要推送, 文案带错误
  await handleCloudAgentHook(core as never, await make({ ...body, id: "evt_3", status: "error", error: "模型超时" }, "d3"), id);
  assert.equal(posted.length, 2);
  assert.match(posted[1]!.text, /模型超时/);
  const state = s.notifyState(id);
  assert.equal(state.lastStatus, "error");
  assert.ok(state.lastDeliveryAt);
  // 轮换期: 逗号分隔的多个签名任意一个对就能过
  const raw4 = JSON.stringify(body);
  const ts4 = Math.floor(Date.now() / 1000);
  const sig4 = "sha256=" + (await hmac(hook.secret, `${ts4}.${raw4}`));
  const req4 = new Request(`${AIOA}/api/v1/cloud-agent/hook/${id}`, {
    method: "POST",
    headers: { "X-Webhook-Id": hook.id, "X-Webhook-Timestamp": String(ts4), "X-Webhook-Signature": `${sig4},sha256=deadbeef`, "X-Webhook-Delivery": "d4" },
    body: raw4,
  });
  assert.equal((await handleCloudAgentHook(core as never, req4, id)).status, 200);
  assert.equal(posted.length, 3);
  // 公开路由不经过 bearer: 直接走 handleHttp 也能进来
  const { handleHttp } = await import("../src/api");
  assert.equal((await handleHttp(core as never, await make(body, "d5"))).status, 200);
  assert.equal(posted.length, 4);
});

test("实时提醒: 发出去的消息由闹钟按退避盯着, 回完往插件群推一条, 超时与连续出错提醒后放弃", async () => {
  const { WatchStore, watch, fire, TIMER_WATCH } = await import("../src/cloud-agent/watch");
  const { CLOUD_AGENT_WATCH_MAX_MS } = await import("@hx-aioa/protocol");
  const { cloud, sql, s, id } = await setup();
  const store = new WatchStore(sql, "p_w");
  const alarms: Record<string, number | undefined> = {};
  const posted: { text: string; channel?: string; action: string }[] = [];
  const core = {
    users: { ownerId: () => OWNER },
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

test("账号: 邮箱区分, 名称分组取云端, 缺的归未分组; 改名分组写回云端; 单账号额度, 换 IP 不带凭据", async () => {
  const { cloud, s, id } = await setup();
  const { listAccounts, patchAccount, accountQuota, accountProxy, rotateProxy, createProject } = await import("../src/cloud-agent/account-ops");
  const list = await listAccounts(s, id);
  assert.deepEqual(list.accounts.map((a) => [a.id, a.email, a.name, a.groupId]), [
    ["a1", "me@example.com", "助理", "g1"],
    ["a3", "new@example.com", "new@example.com", "ungrouped"],
    ["a2", "two@example.com", "写手", "g2"],
  ]);
  assert.ok(list.groups.some((g) => g.id === "ungrouped" && g.name === "未分组"));
  const moved = await patchAccount(s, id, "a3", { name: "新号", groupId: "g2" });
  assert.equal(moved.name, "新号");
  const meta = cloud.calls.find((c) => c.path === "/workspace/metadata")!.body;
  assert.ok(meta.groups.some((g: any) => g.id === "ungrouped"), "未分组随提交在云端建上");
  assert.deepEqual(meta.bots.find((b: any) => b.matchHandle === "new@example.com"), { matchHandle: "new@example.com", name: "新号", groupId: "g2" });
  await assert.rejects(patchAccount(s, id, "a1", { groupId: "nope" }), status(409));
  assert.equal((await accountQuota(s, id, "a1")).meters[0]?.percent, 30);
  assert.deepEqual(await accountProxy(s, id, "a1"), { mode: "socks5", host: "10.0.0.1", port: 1080 });
  assert.deepEqual(await rotateProxy(s, id, "a1"), { proxy: { mode: "http", host: "10.0.0.2", port: 8080 }, probed: 4, removed: 1 });
  assert.equal((await createProject(s, id, "a1", "新项目")).id, "p7");
});

test("进行中: 每条发送都登记, 回调落定后标完成, 太久没回调显示超时", async () => {
  const { s, id } = await setup();
  const sent = await s.sendToProject(id, "a1", "p1", "跑个任务");
  const now = Date.now();
  assert.equal(s.runs(id, now)[0]?.status, "running");
  s.finishRun(id, sent.messageId!, "error", "额度用完", "m10", now);
  assert.deepEqual([s.runs(id, now)[0]?.status, s.runs(id, now)[0]?.error], ["error", "额度用完"]);
  await s.sendToProject(id, "a1", "p1", "再来");
  assert.equal(s.runs(id, Date.now() + 31 * 60_000)[0]?.status, "timeout");
});

test("项目对话: 带实时状态与毫秒时间, 删除与盯实时动态转到云端", async () => {
  const { cloud, s, id } = await setup();
  const { deleteProject, watchAccount } = await import("../src/cloud-agent/account-ops");
  const list = await s.projects(id, "a1");
  assert.deepEqual(list[0], { id: "p2", kind: "project", title: "B", activityAt: 2000, status: "working" });
  assert.equal(list[1]?.activityAt, Date.parse("2026-11-28T00:00:00Z"));
  assert.deepEqual(await deleteProject(s, id, "a1", "p2"), { deleted: true });
  assert.ok(cloud.calls.some((c) => c.method === "DELETE" && c.path === "/accounts/a1/projects/p2"));
  assert.deepEqual(await watchAccount(s, id, "a1"), { watching: true, projectId: "p2" });
  assert.deepEqual(await watchAccount(s, id, "a1", "p1"), { watching: true, projectId: "p1" });
});
