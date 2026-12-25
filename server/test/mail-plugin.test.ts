import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CHANNEL, PATH_MAIL, PATH_MAIL_RULES, type Envelope, type MailInput } from "@hx-aioa/protocol";
import { FileStore } from "../src/files/store";
import { mailIn } from "../src/mail/ingest";
import { Pipeline } from "../src/pipeline";
import { removeMessage } from "../src/recall";
import { SenderStore } from "../src/senders";
import { OWNER_UID, call, chatCore, ownerWho } from "./chat-core";
import { fakeD1 } from "./d1-fake";
import { attachMail } from "./mail-host";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// 邮件插件 (#1408): 切点 ingest.mail 外面一层记 D1 索引与按规则转发; 验证码, 冒充, 推送照内核原样
const TS = 1_800_000_000_000;
const DEV = "dev";

function harness(opt: { d1?: boolean; on?: boolean } = {}) {
  const m = meteredSql(memSql());
  const t = chatCore([], m.sql);
  const bucket = { put: async (_k: string, b: string) => ({ size: b.length }), get: async () => null, delete: async () => undefined } as never;
  const config = { settings: async () => ({}), rules: async () => [], tz: async () => "UTC" };
  const files = new FileStore(m.sql, bucket, undefined);
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never, files, new SenderStore(m.sql));
  Object.assign(t.core, { files, config, pipeline });
  const f = fakeD1();
  const mail = attachMail(t.core, m.sql, OWNER_UID, opt.d1 === false ? null : f.d1, opt.on ?? true);
  t.chats.replaceChat({ channel: DEV, title: "dev", updated: 1 });
  return { m, t, f, svc: mail.svc, routes: mail.host.routesOf("hengxin666.mail") };
}

const otp = (extra: Partial<MailInput> = {}): MailInput => ({ from: "noreply@github.com", to: "me@x.io", subject: "Your verification code", text: "Your verification code is 482913", messageId: "<o1@x>", ts: TS, ...extra });
const news = (i: number, extra: Partial<MailInput> = {}): MailInput => ({ from: "noreply@github.com", to: "me@x.io", subject: `周报 ${i}`, text: "hello", messageId: `<n${i}@x>`, ts: TS + i, ...extra });
const dev = (t: ReturnType<typeof harness>["t"]) => t.store.groupBefore(DEV, Number.MAX_SAFE_INTEGER, 50);

test("验证码信: 仍是 need_me, 码照取; 冒充的带码信不响铃, 规则也不转", async () => {
  const h = harness();
  await h.svc().setConf("rules", [{ id: "r1", on: true, domain: "github.com", channel: DEV, keep: true }]);
  const a = await mailIn(h.t.core, otp(), "cf");
  const ev = h.t.store.get(a.id) as Envelope & { kind: "event" };
  assert.equal(ev.priority, "need_me");
  assert.equal(ev.data.mail?.code, "482913");
  assert.equal(ev.data.mail?.otp?.code, "482913");
  assert.equal(dev(h.t).length, 1, "普通信按规则转了一次");
  const s = await mailIn(h.t.core, otp({ messageId: "<s1@x>", spoof: true }), "cf");
  const sp = h.t.store.get(s.id) as Envelope & { kind: "event" };
  assert.equal(sp.priority, "worth_reading", "冒充的不响铃");
  assert.equal(sp.data.mail?.spoof, true);
  assert.equal(sp.data.severity, "warning");
  assert.equal(dev(h.t).length, 1, "冒充的不转");
  assert.deepEqual((await h.svc().list({ limit: 10 })).sort(), [a.id, s.id].sort(), "两封都进索引");
});

test("规则转发: 转过的信重投直接忽略; keep=false 转完删掉, 索引同步去掉", async () => {
  const h = harness();
  await h.svc().setConf("rules", [{ id: "r1", on: true, domain: "github.com", subject: "周报", channel: DEV, keep: false }]);
  const a = await mailIn(h.t.core, news(1), "cf");
  assert.equal(dev(h.t).length, 1);
  assert.ok(h.t.store.get(a.id)?.deleted, "keep=false 转完删掉");
  assert.deepEqual(await h.svc().list({ limit: 10 }), [], "msg.recall 切面把索引行去掉");
  assert.equal((await h.svc().facets()).vendors.length, 0);
  h.m.reset();
  const again = await mailIn(h.t.core, news(1), "cf");
  assert.deepEqual(again, { id: "", delivered: 0 }, "转过的重投忽略");
  assert.equal(h.m.statements(/^\s*(INSERT|UPDATE|DELETE)/i).length, 0);
  assert.equal(dev(h.t).length, 1);
});

test("删信, 清空, 删群: 索引与计数跟着走", async () => {
  const h = harness();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push((await mailIn(h.t.core, news(i), "cf")).id);
  assert.equal((await h.svc().facets()).vendors[0]?.count, 3);
  await removeMessage(h.t.core, ownerWho, h.t.store.get(ids[0]!)!.seq, "delete");
  assert.equal((await h.svc().facets()).vendors[0]?.count, 2);
  assert.deepEqual((await h.svc().list({ limit: 10 })).sort(), ids.slice(1).sort());
  // 清空邮件群: 内核发 core.chat.cleared, 插件按 Hub 里还在的信对账
  h.t.store.clearGroup(MAIL_CHANNEL, h.t.store.head() + 1);
  h.t.core.l2a.publish(OWNER_UID, "core.chat.cleared", { channel: MAIL_CHANNEL, before: h.t.store.head() + 1 });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(await h.svc().list({ limit: 10 }), []);
  assert.deepEqual((await h.svc().facets()).vendors, []);
  await mailIn(h.t.core, news(9), "cf");
  h.t.core.l2a.publish(OWNER_UID, "core.chat.deleted", { channel: MAIL_CHANNEL });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(await h.svc().list({ limit: 10 }), []);
});

test("路由: 列表与筛选走 D1, 已删的 id 不回; 收信入口不看启用, 停用后列表 404", async () => {
  const h = harness();
  const a = await mailIn(h.t.core, news(1), "cf");
  const b = await mailIn(h.t.core, news(2), "cf");
  const r = (await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL)).body as unknown as { messages: Envelope[]; more: boolean };
  assert.deepEqual(r.messages.map((x) => x.id), [b.id, a.id]);
  // 漏了同步 (直接换墓碑, 没过 msg.recall): 索引里还有, 路由按 Hub 丢掉
  const ev = h.t.store.get(a.id)!;
  h.t.store.put({ ...ev, deleted: { mode: "delete", at: 1, seq: ev.seq } } as Envelope);
  const r2 = (await call(h.t.core, h.routes, ownerWho, "GET", `${PATH_MAIL}?q=${encodeURIComponent("周报")}`)).body as unknown as { messages: Envelope[] };
  assert.deepEqual(r2.messages.map((x) => x.id), [b.id]);
  const put = await call(h.t.core, h.routes, ownerWho, "PUT", PATH_MAIL_RULES, { rules: [{ channel: DEV, domain: "x.com" }] });
  assert.equal(put.status, 200);
  assert.equal(((await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL_RULES)).body as unknown as { rules: unknown[] }).rules.length, 1);
  const off = harness({ on: false });
  assert.equal((await call(off.t.core, off.routes, ownerWho, "GET", PATH_MAIL)).status, 404);
  const pushed = await call(off.t.core, off.routes, ownerWho, "POST", PATH_MAIL, { from: "a@b.com", to: "me@x.io", subject: "hi" });
  assert.equal(pushed.status, 200, "停用了也照收");
  assert.equal(off.f.statements(), 0, "停用时不碰 D1");
});

test("没绑 D1: 收信, 验证码照常, 索引为空", async () => {
  const h = harness({ d1: false });
  const a = await mailIn(h.t.core, otp(), "cf");
  assert.equal(h.t.store.get(a.id)?.priority, "need_me");
  assert.deepEqual(await h.svc().list({ limit: 10 }), []);
});
