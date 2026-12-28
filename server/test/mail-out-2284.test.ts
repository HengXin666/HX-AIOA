import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_FWD_HEADER, PATH_MAIL, PATH_MAIL_FORWARD, parseForward, type Envelope, type MailInput } from "@hx-aioa/protocol";
import { FileStore } from "../src/files/store";
import { ApiFail } from "../src/http";
import { mailIn } from "../src/mail/ingest";
import { ERR_NOT_CF, ERR_NO_SENDER, ERR_OWN_DOMAIN, ERR_UNVERIFIED, setMailMaker } from "../src/mail/send";
import { Pipeline } from "../src/pipeline";
import { SenderStore } from "../src/senders";
import { OWNER_UID, call, chatCore, ownerWho } from "./chat-core";
import { fakeD1 } from "./d1-fake";
import { attachMail } from "./mail-host";
import { memSql } from "./sql";

// 详情手动转到邮箱 (#2284): send_email 发纯文本, 发信地址是 CF 投递地址, 防环头, 拦同域与没验证, CF 拒收 502; 规则的邮箱目标 Hub 不再发
const BOX = "me@gmail.com";
const ROUTING = "loli@woa.qzz.io";
type Sent = { from: string; to: string; raw: string };

function harness(fail?: string) {
  const sql = memSql();
  const t = chatCore([], sql);
  const bucket = { put: async (_k: string, b: string) => ({ size: b.length }), get: async () => null, delete: async () => undefined } as never;
  const config = { settings: async () => ({}), rules: async () => [], tz: async () => "UTC" };
  const files = new FileStore(sql, bucket, undefined);
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never, files, new SenderStore(sql));
  const sent: Sent[] = [];
  const MAIL_OUT = { send: async (m: Sent) => { if (fail) throw new Error(fail); sent.push(m); return { messageId: "x" }; } };
  Object.assign(t.core, { files, config, pipeline, env: { ...t.core.env, MAIL_OUT } });
  const f = fakeD1();
  const mail = attachMail(t.core, sql, OWNER_UID, f.d1);
  t.chats.replaceChat({ channel: "dev", title: "dev", updated: 1 });
  return { t, sent, svc: mail.svc, routes: mail.host.routesOf("hengxin666.mail") };
}
setMailMaker(async (from, to, raw) => ({ from, to, raw }));

const input = (extra: Partial<MailInput> = {}): MailInput => ({ from: "noreply@github.com", name: "GitHub", to: ROUTING, rcpt: ROUTING, subject: "构建失败 #42", text: "第一行\n第二行", messageId: "<m1@x>", ts: 1_800_000_000_000, ...extra });
async function mailOf(h: ReturnType<typeof harness>, extra: Partial<MailInput> = {}, via: "cf" | "api" = "cf"): Promise<Envelope> {
  await mailIn(h.t.core, input(extra), via);
  const r = (await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL)).body as unknown as { messages: Envelope[] };
  return r.messages[0]!;
}
// 顶层 api.ts 把 ApiFail 变成错误回应, 这里照做
const fwd = (h: ReturnType<typeof harness>, id: string, body: unknown) =>
  call(h.t.core, h.routes, ownerWho, "POST", PATH_MAIL_FORWARD.replace("{id}", id), body).catch((e: unknown) => {
    if (!(e instanceof ApiFail)) throw e;
    return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
  });
const decode = (raw: string) => {
  const [head, body] = raw.split("\r\n\r\n");
  return { head: head!, text: Buffer.from(body!.replace(/\r\n/g, ""), "base64").toString("utf8") };
};

test("入参: email 转邮箱 (小写), 否则要 channel", () => {
  assert.deepEqual(parseForward({ email: " Me@Gmail.com " }), { email: BOX });
  assert.deepEqual(parseForward({ channel: "dev" }), { chat: "dev" });
  assert.equal(typeof parseForward({ email: "nope" }), "string");
  assert.equal(typeof parseForward({}), "string");
});

test("手动转到邮箱: 用 CF 投递地址发纯文本, 带防环头, 正文写明附件没转", async () => {
  const h = harness();
  const ev = await mailOf(h);
  const r = await fwd(h, ev.id, { email: BOX });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { email: BOX });
  assert.equal(h.sent.length, 1);
  const s = h.sent[0]!;
  assert.deepEqual([s.from, s.to], [ROUTING, BOX]);
  const { head, text } = decode(s.raw);
  assert.match(head, new RegExp(`^${MAIL_FWD_HEADER}: 1$`, "m"));
  assert.match(head, /^Subject: =\?UTF-8\?B\?/m);
  assert.match(head, /^Message-ID: <.+@woa\.qzz\.io>$/m);
  assert.match(text, /发件人: GitHub <noreply@github\.com>/);
  assert.match(text, /附件没有随信转出/);
  assert.match(text, /第一行\n第二行/);
  assert.equal(h.t.store.groupBefore("dev", Number.MAX_SAFE_INTEGER, 10).length, 0, "不进群");
});

test("手动转到邮箱: 同域, 非 CF 入口, 没验证, 没绑定都 400 带原因; CF 拒收 502", async () => {
  const h = harness();
  const ev = await mailOf(h);
  assert.deepEqual([(await fwd(h, ev.id, { email: "x@woa.qzz.io" })).status, (await fwd(h, ev.id, { email: "x@woa.qzz.io" })).body.error], [400, ERR_OWN_DOMAIN]);
  await h.svc().setConf("dests", [{ email: BOX, verified: false }]);
  assert.equal((await fwd(h, ev.id, { email: BOX })).body.error, ERR_UNVERIFIED);
  const api = await mailOf(h, { messageId: "<m2@x>", subject: "另一封", ts: 1_800_000_100_000 }, "api");
  assert.equal((await fwd(h, api.id, { email: "a@b.com" })).body.error, ERR_NOT_CF);
  assert.equal(h.sent.length, 0);
  const bad = harness("destination address is not a verified address");
  const ev2 = await mailOf(bad);
  const r = await fwd(bad, ev2.id, { email: BOX });
  assert.equal(r.status, 502);
  assert.match(String(r.body.error), /not a verified address/);
  const none = harness();
  Object.assign(none.t.core, { env: {} });
  const ev3 = await mailOf(none);
  assert.equal((await fwd(none, ev3.id, { email: BOX })).body.error, ERR_NO_SENDER);
});

test("规则命中的邮箱目标: Hub 不再发 (Worker 收信时已 forward), 转群照转", async () => {
  const h = harness();
  await h.svc().setConf("rules", [
    { id: "r1", on: true, domain: "github.com", target: { email: BOX }, keep: true, stop: false },
    { id: "r2", on: true, domain: "github.com", target: { chat: "dev" }, keep: true, stop: false },
  ]);
  await mailIn(h.t.core, input(), "cf");
  assert.equal(h.sent.length, 0);
  assert.equal(h.t.store.groupBefore("dev", Number.MAX_SAFE_INTEGER, 10).length, 1);
});
