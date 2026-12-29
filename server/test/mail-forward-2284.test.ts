import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_EDGE_KEY, MAIL_FWD_HEADER, PATH_MAIL_DESTS, PATH_MAIL_RULES, parseMailRules, rulesHit, type MailInfo, type MailInput, type MailRule } from "@hx-aioa/protocol";
import { FileStore } from "../src/files/store";
import { forwardEdge, resetEdgeCache } from "../src/mail/edge";
import { mailNet } from "../src/mail/icon";
import { mailIn } from "../src/mail/ingest";
import { Pipeline } from "../src/pipeline";
import { SenderStore } from "../src/senders";
import { OWNER_UID, call, chatCore, ownerWho } from "./chat-core";
import { fakeD1 } from "./d1-fake";
import { attachMail } from "./mail-host";
import { memSql } from "./sql";

// 转到邮箱 (#2284): 规则目标二选一与 stop, 旧规则读入, Worker 收信时 forward (去重, 防环, 冒充不转), 快照随改规则与启停同步, 目标地址路由
const DEV = "dev";
const OPS = "ops";
const BOX = "me@gmail.com";
const ROUTING = "inbox@woa.qzz.io";
const TS = 1_800_000_000_000;

function harness() {
  const sql = memSql();
  const t = chatCore([], sql);
  const bucket = { put: async (_k: string, b: string) => ({ size: b.length }), get: async () => null, delete: async () => undefined } as never;
  const config = { settings: async () => ({}), rules: async () => [], tz: async () => "UTC" };
  const files = new FileStore(sql, bucket, undefined);
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never, files, new SenderStore(sql));
  Object.assign(t.core, { files, config, pipeline });
  const f = fakeD1();
  const mail = attachMail(t.core, sql, OWNER_UID, f.d1);
  for (const channel of [DEV, OPS]) t.chats.replaceChat({ channel, title: channel, updated: 1 });
  return { t, f, svc: mail.svc, host: mail.host, routes: mail.host.routesOf("hengxin666.mail") };
}

function fakeMsg(headers: Record<string, string> = {}, fail?: string) {
  const sent: { to: string; headers: Record<string, string> }[] = [];
  const msg = {
    from: "noreply@github.com",
    to: ROUTING,
    headers: new Headers(headers),
    raw: new ReadableStream(),
    rawSize: 10,
    setReject: () => undefined,
    forward: async (to: string, h?: Headers) => {
      if (fail) throw new Error(fail);
      sent.push({ to, headers: Object.fromEntries(h?.entries() ?? []) });
      return { messageId: "" };
    },
    reply: async () => ({ messageId: "" }),
  } as unknown as ForwardableEmailMessage;
  return { msg, sent };
}

const input = (extra: Partial<MailInput> = {}): MailInput => ({ from: "NoReply@GitHub.com", to: ROUTING, rcpt: ROUTING, subject: "Run failed", text: "x", messageId: "<a1@x>", ts: TS, ...extra });
const edgeOf = async (h: ReturnType<typeof harness>) => (await h.f.d1.prepare("SELECT v FROM aioa_mail_conf WHERE k = ?").bind(MAIL_EDGE_KEY).first<string>("v")) ?? null;
const put = (h: ReturnType<typeof harness>, rules: unknown[]) => call(h.t.core, h.routes, ownerWho, "PUT", PATH_MAIL_RULES, { rules });
const settle = () => new Promise((r) => setTimeout(r, 20));

test("规则形状: 旧 channel 读成转进群, 邮箱目标校验, stop 默认关", () => {
  const r = parseMailRules({ rules: [{ channel: DEV, domain: "github.com" }, { target: { email: " Me@Gmail.com " }, from: "a@b.com", stop: true }] }) as MailRule[];
  assert.deepEqual(r.map((x) => [x.target, x.stop]), [[{ chat: DEV }, false], [{ email: BOX }, true]]);
  assert.equal(typeof parseMailRules({ rules: [{ target: { email: "not-mail" }, domain: "x.com" }] }), "string");
  assert.equal(typeof parseMailRules({ rules: [{ domain: "x.com" }] }), "string", "没有目标");
});

test("rulesHit: 按顺序, 命中带 stop 的就截断, 不命中的 stop 不算", () => {
  const mail: MailInfo = { from: "a@github.com", to: "me@x.io", vendor: "GitHub", via: "cf" };
  const r = parseMailRules({ rules: [{ channel: "x", domain: "gitlab.com", stop: true }, { channel: DEV, domain: "github.com", stop: true }, { channel: OPS, domain: "github.com" }] }) as MailRule[];
  assert.deepEqual(rulesHit(r, mail, "s").map((x) => x.target), [{ chat: DEV }]);
});

test("Hub 侧: 旧形状存的规则照转; stop 截断; 转邮箱的不进群; GET 回新形状", async () => {
  const h = harness();
  await h.svc().setConf("rules", [
    { id: "r1", on: true, domain: "github.com", channel: DEV, keep: true },
    { id: "r2", on: true, domain: "github.com", target: { email: BOX }, keep: true, stop: true },
    { id: "r3", on: true, domain: "github.com", channel: OPS, keep: true },
  ]);
  await mailIn(h.t.core, input(), "cf");
  assert.equal(h.t.store.groupBefore(DEV, Number.MAX_SAFE_INTEGER, 10).length, 1, "旧规则照转进群");
  assert.equal(h.t.store.groupBefore(OPS, Number.MAX_SAFE_INTEGER, 10).length, 0, "stop 之后的不转");
  const got = (await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL_RULES)).body as unknown as { rules: MailRule[] };
  assert.deepEqual(got.rules[0]?.target, { chat: DEV });
  assert.equal("channel" in got.rules[0]!, false, "不双写 channel");
});

test("快照 edge: 有转邮箱的规则才写, 去掉就删, 停用删, 启用重写", async () => {
  const h = harness();
  await put(h, [{ channel: DEV, domain: "github.com" }]);
  assert.equal(await edgeOf(h), null, "只有转群的不写");
  await put(h, [{ channel: DEV, domain: "github.com" }, { target: { email: BOX }, domain: "github.com" }]);
  const snap = JSON.parse((await edgeOf(h))!) as { rules: MailRule[] };
  assert.deepEqual(snap.rules.map((r) => r.target), [{ email: BOX }], "转群且不带 stop 的不进快照");
  h.host.changed("hengxin666.mail", OWNER_UID, "disabled");
  await settle();
  assert.equal(await edgeOf(h), null, "停用后 Worker 看不到规则");
  h.host.changed("hengxin666.mail", OWNER_UID, "enabled");
  await settle();
  assert.ok(await edgeOf(h), "启用重写");
  await put(h, [{ channel: DEV, domain: "github.com" }]);
  assert.equal(await edgeOf(h), null);
});

test("Worker 收信: 命中就 forward 带防环头, CF 重投不再转, 冒充 / 防环头 / 本路由域名 / 失败都不抛", async () => {
  const h = harness();
  await put(h, [{ target: { email: BOX }, domain: "github.com" }, { target: { email: "x@woa.qzz.io" }, domain: "github.com" }]);
  resetEdgeCache();
  const a = fakeMsg();
  assert.equal(await forwardEdge(h.f.d1, a.msg, input()), 1);
  assert.deepEqual(a.sent, [{ to: BOX, headers: { [MAIL_FWD_HEADER.toLowerCase()]: "1" } }], "本路由域名上的目标跳过");
  const again = fakeMsg();
  assert.equal(await forwardEdge(h.f.d1, again.msg, input()), 0, "同一个收件地址 + Message-ID 只转一次");
  const spoof = fakeMsg();
  assert.equal(await forwardEdge(h.f.d1, spoof.msg, input({ messageId: "<s@x>", spoof: true })), 0);
  const loop = fakeMsg({ [MAIL_FWD_HEADER]: "1" });
  assert.equal(await forwardEdge(h.f.d1, loop.msg, input({ messageId: "<l@x>" })), 0);
  assert.equal(spoof.sent.length + loop.sent.length, 0);
  const bad = fakeMsg({}, "destination address not verified");
  assert.equal(await forwardEdge(h.f.d1, bad.msg, input({ messageId: "<b@x>" })), 0, "没验证的地址只记日志");
  assert.equal(await forwardEdge(h.f.d1, fakeMsg().msg, input({ messageId: "<n@x>", from: "a@other.com" })), 0, "不命中");
});

test("Worker 收信: 快照 60 秒内只读一次 D1; 没表 / 没绑库不抛", async () => {
  const h = harness();
  await put(h, [{ target: { email: BOX }, domain: "github.com" }]);
  resetEdgeCache();
  h.f.reset();
  await forwardEdge(h.f.d1, fakeMsg().msg, input({ messageId: "<c1@x>" }), TS);
  await forwardEdge(h.f.d1, fakeMsg().msg, input({ messageId: "<c2@x>" }), TS + 30_000);
  assert.equal(h.f.log.filter((s) => /^\s*SELECT v FROM/i.test(s.sql)).length, 1);
  resetEdgeCache();
  assert.equal(await forwardEdge(fakeD1().d1, fakeMsg().msg, input()), 0, "新库还没建表");
  assert.equal(await forwardEdge(undefined, fakeMsg().msg, input()), 0);
});

test("目标地址: 没令牌给原因并回缓存; 有令牌查 CF 并缓存, POST 添加", async () => {
  const h = harness();
  const none = (await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL_DESTS)).body as unknown as { dests: unknown[]; error?: string };
  assert.deepEqual(none, { dests: [], error: "没配 CF_MAIL_TOKEN, 在 CF 后台验证转发地址后填进来" });
  assert.equal((await call(h.t.core, h.routes, ownerWho, "POST", PATH_MAIL_DESTS, { email: BOX })).status, 400);
  Object.assign(h.t.core.env, { CF_MAIL_TOKEN: "tok", CF_ACCOUNT_ID: "acc" });
  const rows = [{ email: "B@x.com", verified: "2026-12-01T00:00:00Z" }];
  const seen: string[] = [];
  h.svc();
  mailNet.use(async (url, init) => {
    seen.push(`${init?.method ?? "GET"} ${String(url)}`);
    if (init?.method === "POST") rows.push({ email: JSON.parse(String(init.body)).email, verified: null as never });
    return new Response(JSON.stringify({ success: true, result: init?.method === "POST" ? {} : rows }));
  });
  const got = (await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL_DESTS)).body as unknown as { dests: unknown[] };
  assert.deepEqual(got, { dests: [{ email: "b@x.com", verified: true }] });
  assert.match(seen[0]!, /^GET https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/acc\/email\/routing\/addresses\?page=1/);
  const added = (await call(h.t.core, h.routes, ownerWho, "POST", PATH_MAIL_DESTS, { email: BOX })).body as unknown as { dests: unknown[] };
  assert.deepEqual(added.dests, [{ email: "b@x.com", verified: true }, { email: BOX, verified: false }]);
  mailNet.use(async () => new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }), { status: 403 }));
  const down = (await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL_DESTS)).body as unknown as { dests: unknown[]; error?: string };
  assert.equal(down.dests.length, 2, "CF 出错回缓存");
  assert.match(down.error ?? "", /Authentication error/);
});

test("全部邮件 (all): 不带条件也算, 解析时丢掉条件; 没条件又没 all 被拒", () => {
  const r = parseMailRules({ rules: [{ target: { email: BOX }, all: true, domain: "x.com" }] }) as MailRule[];
  assert.deepEqual([r[0]?.all, r[0]?.domain], [true, undefined]);
  const mail: MailInfo = { from: "anyone@whatever.org", to: "me@x.io", vendor: "", via: "cf" };
  assert.deepEqual(rulesHit(r, mail, "随便").map((x) => x.target), [{ email: BOX }]);
  assert.equal(rulesHit([{ ...r[0]!, on: false }], mail, "s").length, 0, "停用的 all 不命中");
  assert.equal(typeof parseMailRules({ rules: [{ target: { email: BOX } }] }), "string", "空条件不算");
  assert.equal(typeof parseMailRules({ rules: [{ target: { email: BOX }, all: "yes" }] }), "string", "all 只认 true");
});

test("全部邮件 (all): 进 edge 快照, Worker 收信对任意发件人都转", async () => {
  const h = harness();
  await put(h, [{ target: { email: BOX }, all: true }]);
  const snap = JSON.parse((await edgeOf(h))!) as { rules: MailRule[] };
  assert.deepEqual(snap.rules.map((r) => [r.target, r.all]), [[{ email: BOX }, true]]);
  resetEdgeCache();
  const a = fakeMsg();
  assert.equal(await forwardEdge(h.f.d1, a.msg, input({ from: "who@random.net", messageId: "<all@x>" })), 1);
  assert.deepEqual(a.sent.map((s) => s.to), [BOX]);
});
