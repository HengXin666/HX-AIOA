import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CARD_SOURCE, MAIL_CHANNEL, PATH_MAIL, PATH_MAIL_BODY, PATH_MAIL_ITEM, type Envelope, type MailInput } from "@hx-aioa/protocol";
import { FileStore } from "../src/files/store";
import { NS_MAIL, isDoc } from "../src/mail/docs";
import { mailIn } from "../src/mail/ingest";
import { Pipeline } from "../src/pipeline";
import { SenderStore } from "../src/senders";
import { OWNER_UID, call, chatCore, ownerWho } from "./chat-core";
import { fakeD1 } from "./d1-fake";
import { attachMail } from "./mail-host";
import { meteredSql } from "./metered";
import { memSql } from "./sql";
import { fakeVps } from "./vps-fake";

// #1594: 信存邮件插件后端 (VPS pstore), 群里一张聚合卡原地改; ev 至多插 1 条, 推送照每封信算
const TS = 1_800_000_000_000;
const CARD = `${MAIL_CARD_SOURCE}|inbox`;
const INSERT_EV = /^\s*INSERT INTO ev \(/;

function harness() {
  const m = meteredSql(memSql());
  const t = chatCore([], m.sql);
  const r2 = new Map<string, string>();
  const bucket = { put: async (k: string, b: string) => (r2.set(k, b), { size: b.length }), get: async (k: string) => (r2.has(k) ? { text: async () => r2.get(k)! } : null), delete: async (k: string) => void r2.delete(k) } as never;
  const config = { settings: async () => ({}), rules: async () => [], tz: async () => "UTC" };
  const files = new FileStore(m.sql, bucket, undefined);
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never, files, new SenderStore(m.sql));
  Object.assign(t.core, { files, config, pipeline });
  const mail = attachMail(t.core, m.sql, OWNER_UID, fakeD1().d1);
  const vps = fakeVps(() => TS);
  const host = mail.host;
  // 假 VPS 的切面借它的 attach 拿出来, 和邮件插件的切面并排挂
  const probe = { l2a: {} } as { l2a: { aspects?: (p: string) => unknown[] } };
  vps.attach(probe as never);
  const vpsAspect = probe.l2a.aspects!("store.vps.call")[0];
  const l2a = Object.assign(Object.create(Object.getPrototypeOf(host)), host, { aspects: (p: string, a?: never) => (p === "store.vps.call" ? [vpsAspect] : host.aspects(p as never, a)) });
  Object.assign(t.core, { l2a });
  return { m, t, vps, svc: mail.svc, routes: host.routesOf("hengxin666.mail") };
}

const news = (i: number, extra: Partial<MailInput> = {}): MailInput => ({ from: "noreply@github.com", to: "me@x.io", subject: `周报 ${i}`, text: "hello", messageId: `<n${i}@x>`, ts: TS + i, ...extra });
const otp = (i: number): MailInput => news(i, { subject: "Your verification code", text: `Your verification code is 48291${i}` });
const cardOf = (h: ReturnType<typeof harness>) => h.t.store.byDedupe(CARD) as (Envelope & { kind: "event" }) | null;

test("10 封信: INSERT INTO ev 只 1 次 (聚合卡开张), 其余窗口到点并成 1 次原地改; 卡上封数与最新一封对; 整封信在 VPS", async () => {
  const h = harness();
  h.m.reset();
  const ids: string[] = [];
  for (let i = 1; i <= 10; i++) ids.push((await mailIn(h.t.core, news(i), "cf")).id);
  await h.svc().flushCard(h.t.core);
  assert.equal(h.m.statements(INSERT_EV).length, 1);
  assert.equal(h.m.statements(/^\s*UPDATE ev /).length, 1, "其余 9 封在窗口里并成 1 次原地改 (#1608)");
  assert.equal(h.m.statements(/^\s*DELETE FROM ev/).filter((s) => s.written > 0).length, 0);
  const card = cardOf(h)!;
  assert.equal(card.data.mailCard?.n, 10);
  assert.equal(card.data.mailCard?.latest, ids[9]);
  assert.match(card.data.title, /新邮件 10 封: 周报 10/);
  assert.equal(h.vps.rows(NS_MAIL).filter((r) => isDoc(r.key)).length, 10);
  assert.ok(ids.every((id) => id.startsWith("ml_") && !h.t.store.get(id)), "信不进 ev");
  assert.equal(h.t.store.groupBefore(MAIL_CHANNEL, Number.MAX_SAFE_INTEGER, 50).length, 1, "邮件群里只有一张卡");
});

test("主人读过卡之后来的信新起一张 (插 1 次, 换到最新位置), 封数从 1 算", async () => {
  const h = harness();
  await mailIn(h.t.core, news(1), "cf");
  await mailIn(h.t.core, news(2), "cf");
  const first = cardOf(h)!;
  h.t.chats.reads.mark(OWNER_UID, MAIL_CHANNEL, first.seq);
  h.m.reset();
  await mailIn(h.t.core, news(3), "cf");
  const next = cardOf(h)!;
  assert.equal(h.m.statements(INSERT_EV).length, 1);
  assert.ok(next.seq > first.seq);
  assert.equal(next.data.mailCard?.n, 1);
});

test("推送照每封信算: 验证码信让卡响铃并把码放进标题; 普通信原地改不被当成 '同一事件更新' 压掉", async () => {
  const h = harness();
  await mailIn(h.t.core, news(1), "cf");
  const quiet = cardOf(h)!.route?.action;
  await mailIn(h.t.core, otp(2), "cf");
  const card = cardOf(h)!;
  assert.ok(card.route?.action === "alert" || card.route?.action === "push", `验证码信响铃, 实际 ${card.route?.action}`);
  assert.equal(card.priority, "need_me");
  assert.match(card.data.title, /^验证码 482912 · 新邮件 2 封/);
  assert.equal(card.data.mailCard?.otp?.code, "482912");
  assert.notEqual(card.route?.reason, "同一事件更新, 未升级");
  assert.ok(quiet !== undefined);
});

test("列表, 正文, 删信走插件后端; 同一封信原样重投不写", async () => {
  const h = harness();
  const a = await mailIn(h.t.core, news(1, { html: "<p>原文</p>" }), "cf");
  const list = (await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL)).body as unknown as { messages: Envelope[] };
  assert.deepEqual(list.messages.map((x) => x.id), [a.id]);
  const body = await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL_BODY.replace("{id}", a.id));
  assert.equal(body.status, 200);
  h.m.reset();
  const again = await mailIn(h.t.core, news(1, { html: "<p>原文</p>" }), "cf");
  assert.equal(again.id, a.id);
  assert.equal(h.m.statements(INSERT_EV).length, 0);
  const del = await call(h.t.core, h.routes, ownerWho, "DELETE", PATH_MAIL_ITEM.replace("{id}", a.id));
  assert.equal(del.status, 200);
  assert.equal(h.vps.rows(NS_MAIL).filter((r) => isDoc(r.key)).length, 0);
  assert.equal(((await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL)).body as unknown as { messages: Envelope[] }).messages.length, 0);
});

test("VPS 不在: 退回内核照旧写 ev (降级写 CF), 列表从 ev 读到", async () => {
  const h = harness();
  h.vps.state.down = true;
  const a = await mailIn(h.t.core, news(1), "cf");
  assert.ok(h.t.store.get(a.id), "进了 ev");
  h.vps.state.down = false;
  const b = await mailIn(h.t.core, news(2), "cf");
  const list = (await call(h.t.core, h.routes, ownerWho, "GET", PATH_MAIL)).body as unknown as { messages: Envelope[] };
  assert.deepEqual(list.messages.map((x) => x.id).sort(), [a.id, b.id].sort());
});

// #1968: 每封新信在 DO 里等的 VPS 往返. 改前 取旧信 + 写信 + 写卡窗口 + 切面重读 = 4 (冷实例再多取一次窗口 = 5); 改后 取 1 + 写 1
test("每封新信只等 2 次 VPS 往返: 旧信与卡窗口一次取, 整封信与卡窗口一次写, 切面不再重读", async () => {
  const h = harness();
  const trips: number[] = [];
  for (let i = 1; i <= 4; i++) {
    const before = h.vps.calls.length;
    await mailIn(h.t.core, news(i), "cf");
    trips.push(h.vps.calls.length - before);
  }
  assert.deepEqual(trips, [2, 2, 2, 2]);
  await h.svc().flushCard(h.t.core);
  const card = cardOf(h)!;
  assert.equal(card.data.mailCard?.n, 4, "卡上封数不丢");
  assert.equal(h.vps.rows(NS_MAIL).filter((r) => isDoc(r.key)).length, 4);
});
