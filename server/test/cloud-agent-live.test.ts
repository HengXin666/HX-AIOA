import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER } from "./sdk-fixture";
import { memSql } from "./sql";

// 云 Agent 第一批 (运行中发消息, 停止, 实时事件, 附件, 分组折叠) 与通用跳转目标 open
const P = await import("@hx-aioa/protocol");
const { CloudAgentService } = await import("../src/cloud-agent/service");
const { stopProject } = await import("../src/cloud-agent/account-ops");
const { normalizeMessage } = await import("../src/cloud-agent/render");
const { notifyPluginGroup } = await import("../src/cloud-agent/notify");
const { notifyPlugin } = await import("../src/plugins/sdk/notify");
const { payloadOf } = await import("../src/webpush/service");
const { miPayload } = await import("../src/notify");
const { pushOf } = await import("../src/agent-gui");

const env = { TOKEN_SECRET: "s3cret" } as never;
const TOKEN = "t_123";
const PLUGIN = "hengxin666.cloud-agent";

/** 假远端: 工作区两组, 元数据写回改快照; stop 接口可开关 (关时 404, 模拟老云端)。 */
function fakeCloud(stop: boolean) {
  const calls: string[] = [];
  const ws = { groups: [{ id: "g1", name: "工作", collapsed: false }] as any[], bots: [{ id: "b1", name: "助理", groupId: "g1", activeAccountId: "a1" }], accounts: { a1: { id: "a1", handle: "me@x.com" } } };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/api/v1", "")}`;
    calls.push(k);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "POST /workspace/metadata") return (ws.groups = body.groups), Response.json({ ok: true });
    if (k === "POST /accounts/a1/projects/p1/messages") return Response.json({ ok: true, accepted: true, messageId: `m${calls.length}` });
    if (k === "POST /accounts/a1/projects/p1/stop" && stop) return Response.json({ ok: true, stopped: true });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { calls, ws, fetch: fetch as typeof globalThis.fetch };
}
async function setup(stop = true) {
  const cloud = fakeCloud(stop);
  const s = new CloudAgentService(env, memSql(), "p_ca_gw", cloud.fetch, "p_ca_sent", "p_ca_dl", OWNER);
  const g = await s.add({ name: "VPS", base: "https://cloud.example.com", token: TOKEN }, 1);
  return { cloud, s, id: g.id };
}
function fakeCore() {
  const posted: { input: any; source: any; route: any }[] = [];
  const core = {
    chats: { chat: () => null, patchChat: () => undefined },
    rooms: { member: () => true, add: () => undefined },
    users: { ownerId: () => OWNER },
    pipeline: { fromInput: async (input: any, o: any, route: any) => void posted.push({ input, source: o.source, route }) },
  };
  return { posted, core: core as never };
}

test("跳转目标: 四种目标往返, 段都编码, 段数与长度有上限, url 只收 https", () => {
  const all: any[] = [
    { to: "chat", channel: "self:u1:plugin-x" },
    { to: "chat", channel: "g 1", seq: 42 },
    { to: "plugin", plugin: PLUGIN, path: ["gw1", "acc/1", "项目"] },
    { to: "plugin", plugin: PLUGIN },
    { to: "agent-gui", host: "my host", session: "s1" },
    { to: "url", url: "https://example.com/a?b=1" },
  ];
  for (const t of all) assert.deepEqual(P.parseNavHref(P.navHref(t)), t);
  assert.equal(P.navHref(all[2]), "/#/plugins/hengxin666.cloud-agent/gw1/acc%2F1/%E9%A1%B9%E7%9B%AE");
  assert.equal(P.navHref(all[0]), "/#/c/self%3Au1%3Aplugin-x");
  assert.equal(P.navHref(all[4]), "/#/agent/gui/my%20host/s1");
  assert.equal(P.parseNavTarget({ to: "url", url: "http://x.com" }), null);
  assert.equal(P.parseNavTarget({ to: "url", url: "javascript:alert(1)" }), null);
  assert.equal(P.parseNavTarget({ to: "plugin", plugin: PLUGIN, path: Array(9).fill("a") }), null);
  assert.equal(P.parseNavTarget({ to: "plugin", plugin: "../x" }), null);
  assert.equal(P.parseNavTarget({ to: "chat", channel: "x".repeat(P.NAV_SEG_MAX + 1) }), null);
  assert.equal(P.parseNavTarget({ to: "nope" }), null);
  assert.equal(P.parseNavHref("/#/overview"), null);
  assert.deepEqual(P.parseNavHref("#/c/abc"), { to: "chat", channel: "abc" });
});

test("事件流: activity / status 变成账号忙闲, delta 带会话与附件, message 带正文且 bot 当 assistant", () => {
  const ev = (o: unknown) => P.parseCloudAgentStreamEvent(JSON.stringify(o));
  assert.deepEqual(ev({ type: "activity", accountId: "a1", conversationId: "p1", busy: true, text: "正在搜索" }), { type: "busy", accountId: "a1", projectId: "p1", busy: true, text: "正在搜索" });
  assert.deepEqual(ev({ type: "activity", accountId: "a1", sessionId: "p2", busy: false, text: "旧的" }), { type: "busy", accountId: "a1", projectId: "p2", busy: false });
  assert.deepEqual(ev({ type: "status", accountId: "a1", status: "busy" }), { type: "busy", accountId: "a1", busy: true });
  assert.deepEqual(ev({ type: "status", accountId: "a1", status: "online" }), { type: "busy", accountId: "a1", busy: false });
  assert.equal(ev({ type: "status", status: "busy" }), null);
  const d = ev({ type: "message_delta", accountId: "a1", sessionId: "p1", messageId: "r1", text: "你好", media: [{ kind: "image", path: "https://x.com/a.png", name: "a.png", mimeType: "image/png" }, { kind: "file", path: "harkatt://k", name: "b.pdf" }] });
  assert.deepEqual(d, { type: "delta", agentId: "", messageId: "r1", text: "你好", accountId: "a1", projectId: "p1", media: [{ kind: "image", name: "a.png", url: "https://x.com/a.png", mime: "image/png" }, { kind: "file", name: "b.pdf" }] });
  const m = ev({ type: "message", botId: "b1", message: { id: "r1", botId: "b1", accountId: "a1", role: "bot", text: "完成", createdAt: 5, tools: [{ id: "t", name: "search", status: "completed" }] } });
  assert.deepEqual(m, { type: "message", agentId: "b1", messageId: "r1", accountId: "a1", role: "assistant", text: "完成", tools: [{ id: "t", name: "search", status: "done" }], createdAt: 5 });
  assert.deepEqual(ev({ type: "typing", botId: "b1", isTyping: true }), { type: "typing", agentId: "b1", active: true });
  assert.equal(ev({ type: "message_delta", messageId: "x", text: "无主" }), null);
  // BotArk 转发的 Hark 实时动态与逐字 (#248): projectId 指会话, 逐字给到目前为止的全文, 最后一帧 done
  assert.deepEqual(ev({ type: "activity", accountId: "a1", projectId: "p1", conversationId: "p1", busy: true, text: "Searching the web", at: 1 }), { type: "busy", accountId: "a1", projectId: "p1", busy: true, text: "Searching the web" });
  assert.deepEqual(ev({ type: "activity", accountId: "a1", projectId: "p1", busy: false }), { type: "busy", accountId: "a1", projectId: "p1", busy: false });
  assert.deepEqual(ev({ type: "message_delta", accountId: "a1", projectId: "p1", messageId: "hark_r2", text: "你好世界", full: true, done: true, seq: 3 }), { type: "delta", agentId: "", messageId: "hark_r2", text: "你好世界", accountId: "a1", projectId: "p1", done: true });
  assert.equal("done" in ev({ type: "message_delta", accountId: "a1", messageId: "r3", text: "x", done: false })!, false);
});

test("消息渲染: 只有附件不塞空文本块, 摘要写进 text; 什么都没有时 blocks 为空", () => {
  const only = normalizeMessage({ id: "m", role: "assistant", text: "", createdAt: 1, artifacts: [{ name: "报告.pdf", downloadUrl: "https://s3.x/r.pdf", mimeType: "application/pdf", sizeBytes: 10 }, { name: "图.png", path: "harkatt://k", mimeType: "image/png" }] });
  assert.deepEqual(only.blocks, []);
  assert.deepEqual(only.media, [{ kind: "file", name: "报告.pdf", url: "https://s3.x/r.pdf", mime: "application/pdf", size: 10 }, { kind: "image", name: "图.png", mime: "image/png" }]);
  assert.equal(only.text, "[文件] 报告.pdf [图片] 图.png");
  const empty = normalizeMessage({ id: "e", role: "assistant", createdAt: 2 });
  assert.deepEqual(empty.blocks, []);
  assert.equal(empty.media, undefined);
  assert.equal(normalizeMessage({ id: "t", role: "user", text: "hi", createdAt: 3 }).blocks[0]?.type, "markdown");
});

test("分组: 单个 PATCH 收 collapsed, 走 mutate 写回云端; name 与 collapsed 至少一项", async () => {
  assert.deepEqual(P.parseCloudAgentGroup({ collapsed: true }), { collapsed: true });
  assert.deepEqual(P.parseCloudAgentGroup({ name: " 新 ", collapsed: false }), { name: "新", collapsed: false });
  assert.equal(typeof P.parseCloudAgentGroup({}), "string");
  assert.equal(typeof P.parseCloudAgentGroup({ collapsed: "yes" }), "string");
  const { cloud, s, id } = await setup();
  cloud.calls.length = 0;
  await s.renameGroup(id, "g1", { collapsed: true });
  assert.deepEqual(cloud.calls, ["GET /workspace", "POST /workspace/metadata"]);
  assert.deepEqual(cloud.ws.groups.find((x: { id: string }) => x.id === "g1"), { id: "g1", name: "工作", collapsed: true, parentId: "g_root_idle" });
});

test("停止: 云端停了把这个会话还在跑的发送标中断; 老云端 404 回 unsupported 且不动发送", async () => {
  const { s, id } = await setup();
  const sent = await s.sendToProject(id, "a1", "p1", "跑一下");
  assert.deepEqual(await stopProject(s, id, "a1", "p1"), { ok: true });
  assert.equal(s.runs(id).find((r) => r.messageId === sent.messageId)?.status, "interrupted");
  const old = await setup(false);
  const sent2 = await old.s.sendToProject(old.id, "a1", "p1", "跑一下");
  assert.deepEqual(await stopProject(old.s, old.id, "a1", "p1"), { ok: false, unsupported: true });
  assert.equal(old.s.runs(old.id).find((r) => r.messageId === sent2.messageId)?.status, "running");
  assert.equal(P.PATH_CLOUD_AGENT_STOP, "/api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/stop");
});

test("通知带 open: data.open 与 data.url = navHref; plugin 目标只能指向自己; 推送通道带上", async () => {
  const { posted, core } = fakeCore();
  await notifyPluginGroup(core, OWNER, "回复了", undefined, { gateway: "gw1", accountId: "a1", projectId: "p1" });
  const data = posted[0]!.input.data;
  assert.deepEqual(data.open, { to: "plugin", plugin: PLUGIN, path: ["gw1", "a1", "p1"] });
  assert.equal(data.url, "/#/plugins/hengxin666.cloud-agent/gw1/a1/p1");
  assert.equal(posted[0]!.input.channel, "plugin-hengxin666.cloud-agent");
  await notifyPluginGroup(core, OWNER, "无链接");
  assert.equal(posted[1]!.input.data.open, undefined);
  await assert.rejects(notifyPlugin(core, "a.b", OWNER, { text: "x", open: { to: "plugin", plugin: PLUGIN } }), /只能跳到插件自己/);
  await assert.rejects(notifyPlugin(core, "a.b", OWNER, { text: "x", open: { to: "url", url: "http://x" } as never }), /不是合法/);
  await notifyPlugin(core, "a.b", OWNER, { text: "外链", open: { to: "url", url: "https://x.com" } }, { group: "AB" });
  assert.equal(posted[2]!.input.data.url, "https://x.com");
  const env = { seq: 7, kind: "event", source: { id: "system:x", name: "云 Agent" }, channel: "plugin-hengxin666.cloud-agent", data } as never;
  const p = payloadOf(env, 1);
  assert.deepEqual(p.open, data.open);
  assert.equal(p.url, data.url);
  assert.deepEqual(JSON.parse(miPayload(env, "回复了")), { text: "回复了", open: data.open, url: data.url });
  assert.equal(miPayload({ ...(env as object), data: { title: "x", severity: "info" } } as never, "纯文本"), "纯文本");
  const ag = pushOf({ agent: "Codex", host: "h 1", sid: "s1", rid: "r", cwd: "/a/b", tool: { title: "跑命令", kind: "exec" } } as never);
  assert.deepEqual(ag.open, { to: "agent-gui", host: "h 1", session: "s1" });
  assert.equal(ag.url, "/#/agent/gui/h%201/s1");
});

test("回调没到的运行: 最新一页已有完整回复就算完成, 还在跑的与别的会话不动", async () => {
  const { repliedRuns } = await import("../src/cloud-agent/render");
  const run = (messageId: string, projectId: string, status = "running") => ({ messageId, accountId: "a1", projectId, text: "t", at: 1, status }) as never;
  const msgs = [
    { id: "u1", role: "user", text: "q", blocks: [], createdAt: 1 },
    { id: "r1", role: "assistant", text: "好", blocks: [{ type: "markdown", text: "好" }], createdAt: 2 },
    { id: "u2", role: "user", text: "q2", blocks: [], createdAt: 3 },
    { id: "r2", role: "assistant", text: "", blocks: [{ type: "status", state: "working" }], createdAt: 4 },
  ] as never[];
  const runs = [run("u1", "p1"), run("u2", "p1"), run("u1", "p2"), run("u0", "p1", "done")];
  assert.deepEqual(repliedRuns(runs, msgs, "a1", "p1"), [{ messageId: "u1", replyId: "r1" }]);
  assert.deepEqual(repliedRuns(runs, msgs, "a2", "p1"), []);
});
