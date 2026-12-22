import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_BOT_SEND, PATH_CHAT_BOT, PATH_CHAT_BOT_ROTATE, PATH_CHAT_BOTS, PUSH_BOT_RATE_PER_MIN, parsePushBotPayload, type EventData, type PushBotCreated, type PushBotList } from "@hx-aioa/protocol";
import { handleHttp } from "../src/api";
import { createGroup } from "../src/chat-ids";
import type { Core } from "../src/core";
import { Pipeline } from "../src/pipeline";
import { Registry } from "../src/registry";
import { BASE, chatCore } from "./chat-core";

// Workers 才有 timingSafeEqual, 测试里补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

// 群推送机器人第一片 (#718): 群里建 / 列 / 轮换 / 吊销, 令牌只往本群发, 超限 429 带 Retry-After
const OWNER_TOKEN = "owner-secret";
const fill = (p: string, v: Record<string, string>) => p.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(v[k] ?? ""));

function hub() {
  const t = chatCore();
  const registry = new Registry(t.sql);
  const config = { rules: async () => [], settings: async () => ({}), tz: async () => "Asia/Shanghai" };
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never);
  Object.assign(t.core, { registry, config, pipeline, env: { AUTH_TOKEN: OWNER_TOKEN }, l2a: { aspects: () => [], routes: () => [] } });
  const a = createGroup(t.chats, "定时CI通知群").channel;
  const b = createGroup(t.chats, "别的群").channel;
  const http = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await handleHttp(t.core as Core, new Request(BASE + path, { method, headers: { Authorization: `Bearer ${token}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }));
    const text = await res.text();
    return { status: res.status, retry: res.headers.get("Retry-After"), body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
  };
  const owner = (method: string, path: string, body?: unknown) => http(method, path, OWNER_TOKEN, body);
  return { ...t, registry, a, b, http, owner };
}

async function made(h: ReturnType<typeof hub>, name = "Github-CI") {
  const r = await h.owner("POST", fill(PATH_CHAT_BOTS, { channel: h.a }), { name });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as unknown as PushBotCreated;
}

test("建推送机器人: 令牌只在回应里出现一次, 列表里只有前缀, 服务端只存哈希", async () => {
  const h = hub();
  const { bot, token } = await made(h);
  assert.equal(bot.name, "Github-CI");
  assert.equal(bot.channel, h.a);
  assert.ok(token.startsWith(bot.prefix) && token.length > bot.prefix.length);
  const list = (await h.owner("GET", fill(PATH_CHAT_BOTS, { channel: h.a }))).body as unknown as PushBotList;
  assert.deepEqual(list.bots.map((x) => x.id), [bot.id]);
  assert.ok(!JSON.stringify(list).includes(token), "列表不回显令牌");
  const rows = h.sql.exec<{ hash: string; body: string }>("SELECT hash, body FROM apikey").toArray();
  assert.ok(rows.every((r) => !r.hash.includes(token) && !r.body.includes(token)), "库里只有哈希");
  assert.equal((await h.owner("GET", fill(PATH_CHAT_BOTS, { channel: h.b }))).body.bots instanceof Array, true);
  assert.equal(((await h.owner("GET", fill(PATH_CHAT_BOTS, { channel: h.b }))).body as unknown as PushBotList).bots.length, 0, "别的群看不到");
});

test("同群重名 409, 名字必填", async () => {
  const h = hub();
  await made(h);
  assert.equal((await h.owner("POST", fill(PATH_CHAT_BOTS, { channel: h.a }), { name: "Github-CI" })).status, 409);
  assert.equal((await h.owner("POST", fill(PATH_CHAT_BOTS, { channel: h.a }), { name: " " })).status, 400);
});

test("普通 Bearer POST: 群里出现以机器人名字发出的消息, level / title / link 落到消息上", async () => {
  const h = hub();
  const { bot, token } = await made(h);
  const r = await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), token, { text: "镜像同步失败", title: "HX-Workflows", level: "critical", link: { url: "https://github.com/x/y/actions/runs/1", label: "看日志" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ev = h.store.get(r.body.id as string);
  assert.ok(ev);
  assert.equal(ev.channel, h.a);
  assert.equal(ev.source.name, "Github-CI");
  assert.equal(ev.source.type, "pushbot");
  assert.equal(ev.priority, "need_me");
  const data = ev.data as EventData;
  assert.equal(data.title, "HX-Workflows");
  assert.equal(data.summary, "镜像同步失败");
  assert.equal(data.severity, "critical");
  assert.equal(data.url, "https://github.com/x/y/actions/runs/1");
});

test("令牌不能冒充别的机器人, 不能往别的群发, 不能调读接口", async () => {
  const h = hub();
  const one = await made(h, "甲");
  const two = await made(h, "乙");
  assert.equal((await h.http("POST", fill(PATH_BOT_SEND, { bot: two.bot.id }), one.token, { text: "x" })).status, 403);
  assert.equal((await h.http("POST", "/api/v1/messages", one.token, { text: "x", channel: h.b })).status, 403, "白名单只有本群");
  assert.equal((await h.http("GET", "/api/v1/events", one.token)).status, 403, "没有读权限");
  assert.equal((await h.http("POST", fill(PATH_BOT_SEND, { bot: one.bot.id }), OWNER_TOKEN, { text: "x" })).status, 403, "主人令牌也不冒充机器人");
});

test("轮换后旧令牌 401 新令牌能发; 吊销后 401, 历史消息还在", async () => {
  const h = hub();
  const { bot, token } = await made(h);
  const sent = await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), token, { text: "第一条" });
  const rot = (await h.owner("POST", fill(PATH_CHAT_BOT_ROTATE, { channel: h.a, bot: bot.id }))).body as unknown as PushBotCreated;
  assert.notEqual(rot.token, token);
  assert.equal((await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), token, { text: "x" })).status, 401);
  assert.equal((await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), rot.token, { text: "第二条" })).status, 200);
  assert.equal((await h.owner("DELETE", fill(PATH_CHAT_BOT, { channel: h.a, bot: bot.id }))).status, 200);
  assert.equal((await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), rot.token, { text: "x" })).status, 401);
  assert.ok(h.store.get(sent.body.id as string), "吊销不删历史消息");
  assert.equal((await h.owner("DELETE", fill(PATH_CHAT_BOT, { channel: h.a, bot: bot.id }))).status, 404);
});

test("超过每分钟限速返回 429 带 Retry-After", async () => {
  const h = hub();
  const { bot, token } = await made(h);
  for (let i = 0; i < PUSH_BOT_RATE_PER_MIN; i++) assert.equal((await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), token, { text: `第 ${i} 条` })).status, 200);
  const r = await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), token, { text: "超了" });
  assert.equal(r.status, 429);
  const s = Number(r.retry);
  assert.ok(s >= 1 && s <= 60, `Retry-After=${r.retry}`);
});

test("请求体: text 或 markdown 必有其一, level 与 link 校验", () => {
  assert.equal(typeof parsePushBotPayload({}), "string");
  assert.equal(typeof parsePushBotPayload({ text: "a", level: "fatal" }), "string");
  assert.equal(typeof parsePushBotPayload({ text: "a", link: { url: "ftp://x" } }), "string");
  assert.deepEqual(parsePushBotPayload({ markdown: "**挂了**" }), { text: "**挂了**", markdown: true, level: "info" });
  assert.deepEqual(parsePushBotPayload({ text: "a", level: "warning", link: { url: "https://x.dev" } }), { text: "a", markdown: false, level: "warning", link: { url: "https://x.dev" } });
});

test("切点 bot.send: 插件切面能改正文或短路", async () => {
  const h = hub();
  const { bot, token } = await made(h);
  const aspect = { plugin: "p.test", run: async (x: { payload: { text: string } }, next: (y?: unknown) => Promise<unknown>) => (x.payload.text === "静默" ? { id: "skipped" } : next({ ...x, payload: { ...x.payload, text: `[改写] ${x.payload.text}` } })) };
  Object.assign(h.core, { l2a: { aspects: (p: string) => (p === "bot.send" ? [aspect] : []), routes: () => [] } });
  const r = await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), token, { text: "构建失败" });
  assert.equal((h.store.get(r.body.id as string)?.data as EventData).title, "[改写] 构建失败");
  assert.equal((await h.http("POST", fill(PATH_BOT_SEND, { bot: bot.id }), token, { text: "静默" })).body.id, "skipped");
});
