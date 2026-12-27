import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CARD_SOURCE, MAIL_HOLD_MS, type Envelope, type MailHoldItem, type MailInput } from "@hx-aioa/protocol";
import { FileStore } from "../src/files/store";
import { seal } from "../src/gh/crypto";
import { CONF_T } from "../src/mail/d1";
import { MAIL_HOLD_ON, MailHoldCache, REACH_KEY, mailViaHold, urgentMail, type MailHub } from "../src/mail/hold";
import { mailBatchIn, mailIn, mailInOnce } from "../src/mail/ingest";
import { Pipeline } from "../src/pipeline";
import { SenderStore } from "../src/senders";
import { OWNER_UID, chatCore } from "./chat-core";
import { fakeD1 } from "./d1-fake";
import { attachMail } from "./mail-host";
import { meteredSql } from "./metered";
import { memSql } from "./sql";
import { fakeVps } from "./vps-fake";

// #2021: 收信先在主人 VPS 合批; Hub 批内逐封串行 (旧信/转发记录一次取齐, 只发最后一帧), 按 key 去重; Worker 经 hxoad 挂信, 不成照原路
const TS = 1_800_000_000_000;
const CARD = `${MAIL_CARD_SOURCE}|inbox`;

function harness() {
  const m = meteredSql(memSql());
  const t = chatCore([], m.sql);
  const config = { settings: async () => ({}), rules: async () => [], tz: async () => "UTC" };
  const files = new FileStore(m.sql, undefined, undefined);
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never, files, new SenderStore(m.sql));
  Object.assign(t.core, { files, config, pipeline });
  const mail = attachMail(t.core, m.sql, OWNER_UID, fakeD1().d1);
  const vps = fakeVps(() => TS);
  const probe = { l2a: {} } as { l2a: { aspects?: (p: string) => unknown[] } };
  vps.attach(probe as never);
  const vpsAspect = probe.l2a.aspects!("store.vps.call")[0];
  const host = mail.host;
  Object.assign(t.core, { l2a: Object.assign(Object.create(Object.getPrototypeOf(host)), host, { aspects: (p: string, a?: never) => (p === "store.vps.call" ? [vpsAspect] : host.aspects(p as never, a)) }) });
  const frames: Envelope[] = [];
  Object.assign(t.core.sockets, { deliverEv: (ev: Envelope) => frames.push(ev) });
  mail.svc().now = () => TS;
  return { t, vps, frames, svc: mail.svc };
}

const news = (i: number, extra: Partial<MailInput> = {}): MailInput => ({ from: "noreply@github.com", to: "me@x.io", subject: `周报 ${i}`, text: "hello", messageId: `<b${i}@x>`, ts: TS + i, ...extra });
const otp = (i: number) => news(i, { subject: "Your verification code", text: `Your verification code is 77310${i}` });
const item = (i: number, extra: Partial<MailInput> = {}): MailHoldItem => ({ key: `k${i}`, input: news(i, extra) });
const card = (h: ReturnType<typeof harness>) => h.t.store.byDedupe(CARD) as Envelope & { kind: "event" };
const gets = (h: ReturnType<typeof harness>) => h.vps.calls.filter((c) => c.req.op === "get").length;

test("一批 4 封: 按批内顺序进, 卡上封数与最新一封对, 窗口内的预览只发最后一帧; 旧信整批一次取 (逐封要 4 次)", async () => {
  const one = harness();
  await mailIn(one.t.core, news(0), "cf"); // 先开一张卡, 之后的进窗口只发帧
  const f0 = one.frames.length;
  const g0 = gets(one);
  for (let i = 1; i <= 4; i++) await mailIn(one.t.core, news(i), "cf");
  const seqFrames = one.frames.length - f0;
  const seqGets = gets(one) - g0;

  const h = harness();
  await mailIn(h.t.core, news(0), "cf");
  const b0 = h.frames.length;
  const bg0 = gets(h);
  const r = await mailBatchIn(h.t.core, [1, 2, 3, 4].map((i) => item(i)), "cf");
  assert.equal(r.ids.length, 4);
  assert.equal(r.err, undefined);
  assert.equal(new Set(r.ids).size, 4);
  assert.equal(seqFrames, 4);
  assert.equal(h.frames.length - b0, 1, "一批只发最后一帧");
  const last = h.frames.at(-1)!;
  assert.equal(last.kind === "event" && last.data.mailCard?.n, 5);
  assert.equal(last.kind === "event" && last.data.title, "新邮件 5 封: 周报 4");
  assert.equal(seqGets, 4);
  assert.equal(gets(h) - bg0, 1, "整批旧信一次 get");
  // 落库到点后卡与逐封进的一样
  await h.svc().flushCard(h.t.core);
  await one.svc().flushCard(one.t.core);
  assert.deepEqual(card(h).data, card(one).data);
});

test("批里的验证码照旧当场落库响铃, 之前攒的预览帧不再单发", async () => {
  const h = harness();
  await mailIn(h.t.core, news(0), "cf");
  const b0 = h.frames.length;
  const r = await mailBatchIn(h.t.core, [item(1), { key: "k2", input: otp(2) }], "cf");
  assert.equal(r.ids.length, 2);
  const after = h.frames.slice(b0);
  assert.equal(after.length, 1, "只有落库那一帧");
  const c = card(h);
  assert.equal(c.data.mailCard?.n, 3);
  assert.match(c.data.title ?? "", /^验证码 773102/);
});

test("同 key 走批后回落再来不重进: 卡的封数不变, 回原 id; 没有 Message-ID 的信也只进一次", async () => {
  const h = harness();
  const noId = { key: "nk", input: news(9, { messageId: undefined }) };
  const r = await mailBatchIn(h.t.core, [item(1), noId], "cf");
  const n = card(h).data.mailCard?.n;
  const docs = h.vps.rows("aioa.mail").filter((x) => x.key.startsWith("ml_")).length;
  assert.equal((await mailInOnce(h.t.core, news(1), "cf", "k1")).id, r.ids[0]);
  assert.equal((await mailInOnce(h.t.core, noId.input, "cf", "nk")).id, r.ids[1]);
  assert.equal(card(h).data.mailCard?.n, n);
  assert.equal(h.vps.rows("aioa.mail").filter((x) => x.key.startsWith("ml_")).length, docs);
});

test("同 key 正在进时回落等同一次的结果, 不并发进第二次", async () => {
  const h = harness();
  const [a, b] = await Promise.all([mailInOnce(h.t.core, news(5, { messageId: undefined }), "cf", "same"), mailInOnce(h.t.core, news(5, { messageId: undefined }), "cf", "same")]);
  assert.equal(a.id, b.id);
  assert.equal(h.vps.rows("aioa.mail").filter((x) => x.key.startsWith("ml_")).length, 1);
});

test("批里一封进失败: 停在那封, ids 只含前几封 (领头据此报 n)", async () => {
  const h = harness();
  await mailIn(h.t.core, news(0), "cf");
  const r = await mailBatchIn(h.t.core, [item(1), item(2, { from: undefined as never }), item(3)], "cf");
  assert.equal(r.ids.length, 1);
  assert.ok(r.err);
  await h.svc().flushCard(h.t.core);
  assert.equal(card(h).data.mailCard?.n, 2, "第 3 封没跟着进, 留给它自己回落");
});

// ---- Worker ----

const SECRET = "s".repeat(32);
const BASE = "https://vps.example";
type Call = { url: string; body: Record<string, unknown> };

function fakeHub(batch?: (items: MailHoldItem[]) => Promise<{ ids: string[] }>) {
  const ins: { input: MailInput; opt?: { key?: string; ask?: boolean } }[] = [];
  const batches: MailHoldItem[][] = [];
  const hub: MailHub = {
    mailIn: async (input, opt) => (ins.push({ input, opt }), { id: "m1", ...(opt?.ask ? { reach: { base: BASE, token: await seal(SECRET, "admin-tok") } } : {}) }),
    mailBatch: async (items) => (batches.push(items), batch ? batch(items) : { ids: items.map((x) => x.key) }),
  };
  return { hub, ins, batches };
}

function fakeNet(reply: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const net = (async (url: string, init: RequestInit) => {
    const c = { url, body: JSON.parse(String(init.body)) as Record<string, unknown> };
    calls.push(c);
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer admin-tok");
    return reply(c);
  }) as unknown as typeof fetch;
  return { net, calls };
}

const warm = async () => {
  const c = new MailHoldCache();
  c.reach = { base: BASE, token: await seal(SECRET, "admin-tok"), at: TS };
  return c;
};
const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });

test("合批总开关默认开; 关着时有直连地址也不挂 hxoad, 照改前 mailIn 一次, 不带 key 不问地址, 不碰 D1", async () => {
  assert.equal(MAIL_HOLD_ON, true);
  const f = fakeHub();
  const n = fakeNet(() => ok({ ok: true }));
  const db = new Proxy({}, { get: () => assert.fail("关着时不碰 D1") }) as unknown as D1Database;
  await mailViaHold(f.hub, news(1), { on: false, db, secret: SECRET, net: n.net, cache: await warm(), now: TS, key: "a" });
  assert.equal(n.calls.length, 0, "不挂 hxoad");
  assert.equal(f.batches.length, 0);
  assert.deepEqual(f.ins.map((x) => x.opt), [undefined]);
});

test("WAF 整段缓冲 (头与正文 1 秒后一起到): 照样合批, 不当 VPS 不在", async () => {
  const f = fakeHub();
  const n = fakeNet(() => new Promise<Response>((res) => setTimeout(() => res(ok({ ok: true })), 1_000)));
  await mailViaHold(f.hub, news(1), { on: true, secret: SECRET, net: n.net, cache: await warm(), now: TS, key: "buf" });
  assert.equal(f.ins.length, 0, "进了批, 不回落");
  assert.equal(n.calls.length, 1);
});

test("Worker 没有直连地址: 照原路 mailIn 带 key 并问地址, 记进内存与 D1; 下一封冷 isolate 从 D1 取到直接挂 hxoad", async () => {
  const d1 = fakeD1().d1;
  await d1.prepare(`CREATE TABLE IF NOT EXISTS ${CONF_T} (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID`).run();
  const f = fakeHub();
  const n = fakeNet(() => ok({ ok: true }));
  const c = new MailHoldCache();
  await mailViaHold(f.hub, news(1), { on: true, db: d1, secret: SECRET, net: n.net, cache: c, now: TS, key: "a" });
  assert.deepEqual(f.ins.map((x) => x.opt), [{ key: "a", ask: true }]);
  assert.equal(n.calls.length, 0);
  assert.equal(c.reach?.base, BASE);
  const row = await d1.prepare(`SELECT v FROM ${CONF_T} WHERE k = ?`).bind(REACH_KEY).first<{ v: string }>();
  assert.equal(JSON.parse(row!.v).base, BASE);
  await mailViaHold(f.hub, news(2), { on: true, db: d1, secret: SECRET, net: n.net, cache: new MailHoldCache(), now: TS, key: "b" });
  assert.equal(f.ins.length, 1, "第二封挂 hxoad 回 ok, 不进 Hub");
  assert.equal(n.calls[0]!.url, `${BASE}/v1/admin/mailhold`);
  assert.deepEqual(n.calls[0]!.body, { key: "b", input: news(2), now: false, window_ms: MAIL_HOLD_MS });
});

test("Worker 是领头: 整批一次 mailBatch, 报 done n, 自己那封在里面就完事", async () => {
  const f = fakeHub();
  const items = [{ key: "me", input: news(1) }, item(2)];
  const n = fakeNet((c) => (c.url.endsWith("/done") ? ok({ ok: true }) : ok({ lead: "7", items })));
  await mailViaHold(f.hub, news(1), { on: true, secret: SECRET, net: n.net, cache: await warm(), now: TS, key: "me" });
  assert.deepEqual(f.batches, [items]);
  assert.equal(f.ins.length, 0);
  assert.deepEqual(n.calls[1], { url: `${BASE}/v1/admin/mailhold/done`, body: { id: "7", n: 2 } });
});

test("领头那批进不去: 报 done n=0 让其余回落, 自己照原路进一次 (同 key)", async () => {
  const f = fakeHub(async () => {
    throw new Error("DO 忙");
  });
  const n = fakeNet((c) => (c.url.endsWith("/done") ? ok({ ok: true }) : ok({ lead: "8", items: [{ key: "me", input: news(1) }] })));
  await mailViaHold(f.hub, news(1), { on: true, secret: SECRET, net: n.net, cache: await warm(), now: TS, key: "me" });
  assert.deepEqual(n.calls[1]!.body, { id: "8", n: 0 });
  assert.deepEqual(f.ins.map((x) => x.opt), [{ key: "me" }]);
});

test("hxoad 回 fallback / 5xx / 连不上: 照原路进一次, 带同一个 key, 不问地址", async () => {
  for (const reply of [() => ok({ fallback: true }), () => new Response("x", { status: 502 }), () => Promise.reject(new Error("ECONNREFUSED"))]) {
    const f = fakeHub();
    const n = fakeNet(reply as never);
    await mailViaHold(f.hub, news(1), { on: true, secret: SECRET, net: n.net, cache: await warm(), now: TS, key: "z" });
    assert.deepEqual(f.ins.map((x) => x.opt), [{ key: "z" }]);
  }
});

test("hxoad 总超时没结果: 不卡收信, 照原路进一次; 10 分钟内不再挂, 地址留着", async () => {
  const f = fakeHub();
  const n = fakeNet(() => new Promise<Response>(() => undefined));
  const net = ((url: string, init: RequestInit) => new Promise<Response>((_, rej) => (void n.net(url, init), init.signal?.addEventListener("abort", () => rej(new Error("aborted")))))) as unknown as typeof fetch;
  const c = await warm();
  const t0 = Date.now();
  await mailViaHold(f.hub, news(1), { on: true, secret: SECRET, net, cache: c, now: TS, key: "slow", totalMs: 50 });
  assert.ok(Date.now() - t0 < 1_000);
  assert.deepEqual(f.ins.map((x) => x.opt), [{ key: "slow" }]);
  await mailViaHold(f.hub, news(2), { on: true, secret: SECRET, net, cache: c, now: TS + 1000, key: "next", totalMs: 50 });
  assert.equal(n.calls.length, 1, "熔断期内不再挂");
  assert.equal(f.ins.length, 2);
  assert.ok(c.reach);
});

test("hxoad 未升级 (404): 10 分钟内不再挂, 地址留着; 令牌失效 (401): 忘掉地址, 下一封问新的", async () => {
  const f = fakeHub();
  const n404 = fakeNet(() => new Response("", { status: 404 }));
  const c = await warm();
  await mailViaHold(f.hub, news(1), { on: true, secret: SECRET, net: n404.net, cache: c, now: TS, key: "a" });
  await mailViaHold(f.hub, news(2), { on: true, secret: SECRET, net: n404.net, cache: c, now: TS + 1000, key: "b" });
  assert.equal(n404.calls.length, 1);
  assert.equal(f.ins.length, 2);
  assert.ok(c.reach);
  const c2 = await warm();
  const n401 = fakeNet(() => new Response("", { status: 401 }));
  await mailViaHold(f.hub, news(3), { on: true, secret: SECRET, net: n401.net, cache: c2, now: TS, key: "c" });
  assert.equal(c2.reach, null);
});

test("验证码信标 now (hxoad 当场封批), 冒充的不标", () => {
  assert.equal(urgentMail(otp(1)), true);
  assert.equal(urgentMail({ ...otp(1), spoof: true }), false);
  assert.equal(urgentMail(news(1)), false);
});
