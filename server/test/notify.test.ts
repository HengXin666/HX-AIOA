import assert from "node:assert/strict";
import { test } from "node:test";
import { MENTION_ALL, dmChannel, domainTarget, type ChatMeta, type Envelope, type Priority, type Project } from "@hx-aioa/protocol";
import { Pipeline } from "../src/pipeline";
import { migrateMuted } from "../src/projects/migrate";
import { memberRecipients, notifies } from "../src/projects/push";
import { b64url } from "../src/webpush/crypto";
import { WebPush } from "../src/webpush/service";
import { WebPushStore } from "../src/webpush/store";
import { memSql } from "./sql";
import { OWNER_UID, chatCore } from "./chat-core";
import { TEAM, projectCore } from "./project-kit";

// 提醒 (#259): 推送判定, PUT /me/notify, 旧免打扰迁移
const G1 = "1001";
const G2 = "1002";
const G3 = "1003";
const ME = OWNER_UID;
const proj = (id: string): Project => ({ id, workspace: TEAM, name: id, access: "public", status: "active", createdBy: ME, created: 1, ord: 0 });

// 母号是 j:p 成员: G1 G2 在域 d1, G3 在 j:q (母号只看得到, 不是成员)
function setup() {
  const t = chatCore(["u_a"]);
  for (const id of ["j:p", "j:q"]) t.projects.ensureProject(proj(id));
  t.projects.joinProject("j:p", ME, "member");
  t.projects.createDomain({ id: "d1", project: "j:p", name: "域" });
  t.projects.setPlace({ channel: G1, project: "j:p", domain: "d1", ord: 0 });
  t.projects.setPlace({ channel: G2, project: "j:p", domain: "d1", ord: 1 });
  t.projects.setPlace({ channel: G3, project: "j:q", ord: 0 });
  return t;
}

type Msg = { channel: string; mentions?: string[]; agent?: boolean; ctx?: boolean; by?: string; system?: boolean; reply?: boolean };
const CTX_BOT = { id: "ctx:ctx_ab", name: "Codex", type: "ctx" };
const ev = (m: Msg): Envelope => {
  const source = m.system ? { id: "system:x", name: "x" } : m.ctx ? CTX_BOT : m.agent ? { id: "s_bot", name: "bot", type: "agent" } : { id: "user:u_a", name: "a", type: "user" };
  const by = m.agent || m.ctx || m.system ? {} : { by: m.by ?? "u_a" };
  return { id: "e", seq: 0, ts: 1, kind: "event", source, channel: m.channel, priority: "happening", data: { title: "hi", severity: "normal" }, ...by, ...(m.mentions ? { mentions: m.mentions } : {}), ...(m.reply ? { reply: { seq: 1 } } : {}) } as Envelope;
};

test("默认: 只推 @ 我, 引用带的 @, @全体与自己的 Agent; 自己发的不推; 告警照规则", () => {
  const t = setup();
  const push = (m: Msg) => notifies(t.core, ev(m), ME, false);
  assert.equal(push({ channel: G1 }), false);
  assert.equal(push({ channel: G1, mentions: [ME] }), true);
  assert.equal(push({ channel: G1, mentions: [ME], reply: true }), true);
  assert.equal(push({ channel: G1, mentions: [MENTION_ALL] }), true);
  assert.equal(push({ channel: G1, agent: true }), true);
  assert.equal(push({ channel: G1, by: ME, mentions: [ME] }), false);
  assert.equal(push({ channel: G1, system: true }), false);
});

// 旧架构的群 (#573): 推送源没有 channel, 群是 source.name
const pushEv = (priority: Priority, remind = false): Envelope =>
  ({ id: "p", seq: 0, ts: 1, kind: "event", source: { id: "probe:gh", name: "GitHub", type: "github" }, priority, data: { title: "CI 失败", severity: "normal", ...(remind ? { remind: { at: 1 } } : {}) } }) as Envelope;

test("推送源的群按提醒模式: 默认只推 need_me 与定时提醒, 免打扰只推定时提醒, 全部提醒都推", () => {
  const t = setup();
  const push = (p: Priority, remind = false) => notifies(t.core, pushEv(p, remind), ME, false);
  assert.equal(push("happening"), false);
  assert.equal(push("worth_reading"), false);
  assert.equal(push("need_me"), true);
  assert.equal(push("happening", true), true);
  t.projects.setNotify(ME, "GitHub", "mute");
  assert.equal(push("need_me"), false);
  assert.equal(push("happening", true), true);
  t.projects.setNotify(ME, "GitHub", "all");
  assert.equal(push("worth_reading"), true);
});

test("单聊没免打扰每条都推, 免打扰 @ 我与 @全体也不推, 自己发的不推", () => {
  const t = setup();
  const dm = dmChannel(ME, "u_a");
  const push = (m: Msg) => notifies(t.core, ev(m), ME, false);
  assert.equal(push({ channel: dm }), true);
  assert.equal(push({ channel: dm, by: ME }), false);
  t.projects.setNotify(ME, dm, "mute");
  assert.equal(push({ channel: dm }), false);
  assert.equal(push({ channel: dm, mentions: [ME] }), false);
  assert.equal(push({ channel: dm, mentions: [MENTION_ALL] }), false);
});

test("群免打扰: 什么都不推, @ 我, @全体与自己的 Agent 都不推", () => {
  const t = setup();
  t.projects.setNotify(ME, G1, "mute");
  const push = (m: Msg) => notifies(t.core, ev(m), ME, false);
  assert.equal(push({ channel: G1, mentions: [ME] }), false);
  assert.equal(push({ channel: G1, mentions: [MENTION_ALL] }), false);
  assert.equal(push({ channel: G1 }), false);
  assert.equal(push({ channel: G1, agent: true }), false);
});

test("域免打扰管到域下的群; 群显式 default 盖住域; 全局全部提醒按优先级", () => {
  const t = setup();
  t.projects.setNotify(ME, domainTarget("d1"), "mute");
  t.projects.setNotify(ME, G2, "default");
  const push = (m: Msg, all = false) => notifies(t.core, ev(m), ME, all);
  assert.equal(push({ channel: G1, agent: true }), false);
  assert.equal(push({ channel: G1, mentions: [MENTION_ALL] }), false);
  assert.equal(push({ channel: G2, agent: true }), true);
  assert.equal(push({ channel: G1 }, true), false);
  assert.equal(push({ channel: G2 }, true), false);
  t.projects.setNotify(ME, domainTarget("d1"), null);
  assert.equal(push({ channel: G1 }, true), true);
});

test("外接机器人 (来源 ctx) 的话按提醒设置: 默认只推 @ 我, 免打扰 @ 也不推, 全部提醒都推, 非成员不推", () => {
  const t = setup();
  const push = (m: Msg) => notifies(t.core, ev(m), ME, false);
  assert.equal(push({ channel: G1, ctx: true }), false);
  assert.equal(push({ channel: G1, ctx: true, mentions: [ME] }), true);
  t.projects.setNotify(ME, G1, "mute");
  assert.equal(push({ channel: G1, ctx: true }), false);
  assert.equal(push({ channel: G1, ctx: true, mentions: [MENTION_ALL] }), false);
  t.projects.setNotify(ME, G1, "all");
  assert.equal(push({ channel: G1, ctx: true }), true);
  assert.equal(push({ channel: G3, ctx: true, mentions: [ME] }), false);
});

test("看得到但不是项目成员 (系统管理员) 不推, @ 了也不推", () => {
  const t = setup();
  assert.equal(notifies(t.core, ev({ channel: G3, mentions: [ME] }), ME, true), false);
});

test("兜底推送按判定排: 群里没 @ 我的话不排, @ 我才排", async () => {
  const t = setup();
  // 兜底改在内存 (安卓没连着就立刻推): 数插件通道收到的推送
  const armed: number[] = [];
  const timers = { set: async () => {} } as never;
  const storage = { put: async () => {}, get: async () => undefined, delete: async () => true } as never;
  const p = new Pipeline({ MIPUSH_APP_SECRET: "s" } as never, storage, t.store, { rules: async () => [] } as never, {} as never, t.core.sockets, timers);
  p.ext = { before: (ev) => ev, route: () => undefined, saved() {}, transport: async (job) => (armed.push(job.seq), true), hasTransport: () => true };
  p.notifies = async (e) => notifies(t.core, e, ME, false);
  const route = { action: "push" as const, channels: ["ws" as const, "mipush" as const], reason: "群聊" };
  const input = { kind: "event" as const, channel: G1, data: { title: "hi", severity: "normal" as const } };
  const source = { id: "user:u_a", name: "a", type: "user" };
  await p.fromInput(input, { source, by: "u_a" }, route);
  assert.deepEqual(armed, []);
  await p.fromInput({ ...input, mentions: [ME] }, { source, by: "u_a" }, route);
  assert.equal(armed.length, 1);
});

// 子号离线推送 (#532): Web Push 订阅按账号存, 推送按收件人自己的提醒设置判定; 子号只走 Web Push, 母号不变
const SUB = "u_b";
async function vapid() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { VAPID_PUBLIC_KEY: b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))), VAPID_PRIVATE_KEY: jwk.d!, VAPID_SUBJECT: "mailto:ops@example.com", MIPUSH_APP_SECRET: "s", MIPUSH_PACKAGE: "p" };
}
async function subOf(endpoint: string) {
  const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  return { endpoint, keys: { p256dh: b64url(new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey))), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) } };
}
const OWNER_EP = "https://push.example.com/owner";
const SUB_EP = "https://push.example.com/sub";

async function subSetup(online: string[] = []) {
  const t = chatCore(["u_a", SUB]);
  t.projects.ensureProject(proj("j:p"));
  t.projects.joinProject("j:p", ME, "member");
  t.projects.joinProject("j:p", SUB, "member");
  t.projects.setPlace({ channel: G1, project: "j:p", ord: 0 });
  const env = await vapid();
  const web = new WebPush(env as never, new WebPushStore(memSql()), (d) => online.includes(d), () => ME);
  web.store.put(ME, "web-owner", await subOf(OWNER_EP));
  web.store.put(SUB, "web-sub", await subOf(SUB_EP));
  Object.assign(t.core, { webpush: web });
  const transport: number[] = [];
  const storage = { put: async () => {}, get: async () => undefined, delete: async () => true } as never;
  const p = new Pipeline(env as never, storage, t.store, { rules: async () => [] } as never, {} as never, t.core.sockets, { set: async () => {} } as never);
  p.ext = { before: (ev) => ev, route: () => undefined, saved() {}, transport: async (job) => (transport.push(job.seq), true), hasTransport: () => true };
  p.webpush = web;
  p.core = () => t.core;
  p.notifies = async (e) => notifies(t.core, e, ME, false);
  p.recipients = (e) => memberRecipients(t.core, e);
  const hits: string[] = [];
  globalThis.fetch = (async (url: string) => (hits.push(url), new Response(null, { status: 201 }))) as typeof fetch;
  const route = { action: "push" as const, channels: ["ws" as const, "mipush" as const, "webpush" as const], reason: "群聊" };
  const say = async (m: { by?: string; mentions?: string[] }) => {
    const by = m.by ?? "u_a";
    await p.fromInput({ kind: "event", channel: G1, data: { title: "hi", severity: "normal" }, ...(m.mentions ? { mentions: m.mentions } : {}) }, { source: { id: `user:${by}`, name: by, type: "user" }, by }, route);
    await new Promise((r) => setTimeout(r, 50));
  };
  return { t, web, p, say, hits, transport };
}

test("子号: 提醒按自己的设置判定 (默认只推 @ 我, 免打扰不推, 非成员不推, 自己发的不推)", async () => {
  const { t } = await subSetup();
  const push = (m: Msg) => notifies(t.core, ev(m), SUB, false);
  assert.equal(push({ channel: G1 }), false);
  assert.equal(push({ channel: G1, mentions: [SUB] }), true);
  assert.equal(push({ channel: G1, mentions: [MENTION_ALL] }), true);
  assert.equal(push({ channel: G1, mentions: [ME] }), false);
  assert.equal(push({ channel: G1, by: SUB, mentions: [SUB] }), false);
  assert.equal(push({ channel: G3, mentions: [SUB] }), false);
  t.projects.setNotify(SUB, G1, "mute");
  assert.equal(push({ channel: G1, mentions: [SUB] }), false);
  t.projects.setNotify(SUB, G1, "all");
  assert.equal(push({ channel: G1 }), true);
});

test("子号离线推送: 被 @ 只发子号自己的 Web 订阅, 不走厂商通道与推送插件; 没 @ 或免打扰不发; 母号照旧", async () => {
  const realFetch = globalThis.fetch;
  try {
    const { t, web, say, hits, transport } = await subSetup();
    assert.deepEqual(web.members(), [SUB]);
    await say({ mentions: [SUB] });
    assert.deepEqual(hits, [SUB_EP]);
    assert.deepEqual(transport, []);
    hits.length = 0;
    await say({});
    assert.deepEqual(hits, []);
    t.projects.setNotify(SUB, G1, "mute");
    await say({ mentions: [SUB] });
    assert.deepEqual(hits, []);
    t.projects.setNotify(SUB, G1, null);
    // @ 母号: 母号走原来的兜底 (插件通道收到, 浏览器照发), 子号不发
    await say({ mentions: [ME] });
    assert.equal(transport.length, 1);
    assert.deepEqual(hits, [OWNER_EP]);
    hits.length = 0;
    // 子号自己发的不推给自己
    await say({ by: SUB, mentions: [SUB] });
    assert.deepEqual(hits, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("子号离线推送: 页面开着的设备跳过; 退订后不再是收件人", async () => {
  const realFetch = globalThis.fetch;
  try {
    const { web, say, hits } = await subSetup(["web-sub"]);
    await say({ mentions: [SUB] });
    assert.deepEqual(hits, []);
    web.store.remove(SUB, "web-sub");
    assert.deepEqual(web.members(), []);
    assert.equal(web.ready(SUB), false);
    assert.equal(web.ready(), true);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("PUT /me/notify: 项目成员能设群与域, 非成员 403; null 清除; 域的设置进 DomainView.notify", async () => {
  const t = projectCore();
  t.projects.ensureProject(proj("j:p"));
  t.projects.joinProject("j:p", "u_in", "member");
  t.projects.createDomain({ id: "d1", project: "j:p", name: "域" });
  t.projects.setPlace({ channel: G1, project: "j:p", domain: "d1", ord: 0 });
  const put = (uid: string, target: string, mode: string | null) => t.req(uid, "PUT", "/me/notify", { target, mode });
  assert.equal((await put("u_out", G1, "mute")).status, 403);
  assert.equal((await put("u_out", "d:d1", "mute")).status, 403);
  assert.equal((await put("owner", "d:d1", "mute")).status, 403);
  assert.equal((await put("u_in", "d:nope", "mute")).status, 404);
  assert.equal((await put("u_in", G1, "loud")).status, 400);
  assert.equal((await put("u_in", "d:d1", "mute")).status, 200);
  const domainMode = async () => ((await t.req("u_in", "GET", "/projects")).body.projects as { id: string; domains: { id: string; notify: string }[] }[]).find((p) => p.id === "j:p")?.domains[0]?.notify;
  assert.equal(await domainMode(), "mute");
  assert.equal((await put("u_in", "d:d1", null)).status, 200);
  assert.equal(await domainMode(), undefined);
  assert.equal((await put("u_in", "d:d1", "default")).status, 200);
  assert.equal(await domainMode(), "default");
  assert.equal((await put("u_in", G1, "all")).status, 200);
  const chat = async () => ((await t.req("u_in", "GET", "/chats")).body.chats as ChatMeta[]).find((c) => c.channel === G1);
  assert.equal((await chat())?.notify, "all");
});

test("迁移旧免打扰: 成员行, chat_pref 与母号群资料里的 muted 迁成 mute, 字段删掉, 只跑一次", () => {
  const t = setup();
  const legacyMuted = (g: string) => (t.chats.chat(g) as { muted?: boolean } | null | undefined)?.muted;
  t.sql.exec("INSERT INTO room_member (grp, member, role, joined, prefs) VALUES (?, 'u_a', 'member', 1, ?)", G1, JSON.stringify({ muted: true, pinned: true }));
  t.sql.exec("INSERT INTO chat_pref (grp, uid, prefs) VALUES (?, 'u_b', ?)", G2, JSON.stringify({ muted: true }));
  t.sql.exec("INSERT INTO chat_pref (grp, uid, prefs) VALUES (?, 'u_c', ?)", G2, JSON.stringify({ muted: false, pinned: true }));
  t.chats.replaceChat({ channel: G3, updated: 1, muted: true } as ChatMeta);
  t.chats.patchChat("plain", { title: "x" });
  assert.equal(migrateMuted(t.chats, t.sql, (fn) => fn(), ME), 3);
  assert.equal(t.projects.notifyMode("u_a", G1), "mute");
  assert.equal(t.projects.notifyMode("u_b", G2), "mute");
  assert.equal(t.projects.notifyMode("u_c", G2), undefined);
  assert.equal(t.projects.notifyMode(ME, G3), "mute");
  assert.deepEqual(t.rooms.member(G1, "u_a")?.prefs, { pinned: true });
  const prefs = t.sql.exec<{ uid: string; prefs: string }>("SELECT uid, prefs FROM chat_pref ORDER BY uid").toArray();
  assert.deepEqual(prefs.map((r) => JSON.parse(r.prefs)), [{}, { pinned: true }]);
  assert.equal(legacyMuted(G3), undefined);
  t.chats.replaceChat({ channel: G1, updated: 1, muted: true } as ChatMeta);
  assert.equal(migrateMuted(t.chats, t.sql, (fn) => fn(), ME), 0);
  assert.equal(legacyMuted(G1), true);
});
