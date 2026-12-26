import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CARD_SOURCE, type Envelope, type MailInput } from "@hx-aioa/protocol";
import { FileStore } from "../src/files/store";
import { mailIn } from "../src/mail/ingest";
import { CARD_BATCH_MS } from "../src/mail/service";
import { Pipeline } from "../src/pipeline";
import { SenderStore } from "../src/senders";
import { OWNER_UID, chatCore } from "./chat-core";
import { fakeD1 } from "./d1-fake";
import { attachMail } from "./mail-host";
import { meteredSql } from "./metered";
import { memSql } from "./sql";
import { fakeVps } from "./vps-fake";

// #1608: 聚合卡的落库改动按窗口 (15 分钟) 合并; 第一封立刻落库, 窗口内的只发实时帧, 到点一次改; 要响铃的不排队
const TS = 1_800_000_000_000;
const CARD = `${MAIL_CARD_SOURCE}|inbox`;
const INSERT_EV = /^\s*INSERT INTO ev \(/;
const UPDATE_EV = /^\s*UPDATE ev /;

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
  const clock = { now: TS };
  mail.svc().now = () => clock.now;
  return { m, t, svc: mail.svc, frames, clock };
}

const news = (i: number, extra: Partial<MailInput> = {}): MailInput => ({ from: "noreply@github.com", to: "me@x.io", subject: `周报 ${i}`, text: "hello", messageId: `<b${i}@x>`, ts: TS + i, ...extra });
const otp = (i: number) => news(i, { subject: "Your verification code", text: `Your verification code is 77310${i}` });
const card = (h: ReturnType<typeof harness>) => h.t.store.byDedupe(CARD) as Envelope & { kind: "event" };

test("窗口内 10 封普通信: 落库只有开张 1 次插入, 到点 1 次原地改; 每封都给在线端发了一帧, 帧上的封数跟着涨", async () => {
  const h = harness();
  h.m.reset();
  for (let i = 1; i <= 10; i++) await mailIn(h.t.core, news(i), "cf");
  assert.equal(h.m.statements(INSERT_EV).length, 1);
  assert.equal(h.m.statements(UPDATE_EV).length, 0, "窗口没到不写库");
  const cards = h.frames.filter((f) => f.kind === "event" && f.data.mailCard);
  assert.equal(cards.length, 10);
  assert.deepEqual(cards.map((f) => (f.kind === "event" ? f.data.mailCard?.n : 0)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(cards.every((f) => f.seq === card(h).seq), "帧是同一张卡同 seq");
  h.clock.now += CARD_BATCH_MS;
  await h.svc().flushCard(h.t.core);
  assert.equal(h.m.statements(UPDATE_EV).length, 1);
  assert.equal(card(h).data.mailCard?.n, 10);
  assert.match(card(h).data.title, /新邮件 10 封: 周报 10/);
});

test("窗口内来了验证码信: 不排队, 连同攒着的立刻落库并响铃; 之后到点没有攒着的不再写", async () => {
  const h = harness();
  await mailIn(h.t.core, news(1), "cf");
  await mailIn(h.t.core, news(2), "cf");
  h.m.reset();
  await mailIn(h.t.core, otp(3), "cf");
  assert.equal(h.m.statements(UPDATE_EV).length, 1);
  const c = card(h);
  assert.equal(c.data.mailCard?.n, 3);
  assert.equal(c.data.mailCard?.otp?.code, "773103");
  assert.ok(c.route?.action === "alert" || c.route?.action === "push", `响铃, 实际 ${c.route?.action}`);
  h.m.reset();
  await h.svc().flushCard(h.t.core);
  assert.equal(h.m.statements(UPDATE_EV).length, 0);
});

test("实例在窗口里被回收: 攒着的信存在 VPS, 窗口到点的那一探照样一次落库, 封数不丢", async () => {
  const h = harness();
  for (let i = 1; i <= 4; i++) await mailIn(h.t.core, news(i), "cf");
  Object.assign(h.svc(), { batch: null, wrote: 0, restored: false });
  h.clock.now += CARD_BATCH_MS;
  h.m.reset();
  await h.svc().flushCard(h.t.core);
  assert.equal(h.m.statements(UPDATE_EV).length, 1);
  assert.equal(card(h).data.mailCard?.n, 4);
  h.m.reset();
  Object.assign(h.svc(), { batch: null, wrote: 0, restored: false });
  await h.svc().flushCard(h.t.core);
  assert.equal(h.m.statements(UPDATE_EV).length, 0, "落过的不再落");
});

test("距上次落库超过窗口的第一封立刻落库", async () => {
  const h = harness();
  await mailIn(h.t.core, news(1), "cf");
  h.clock.now += CARD_BATCH_MS;
  h.m.reset();
  await mailIn(h.t.core, news(2), "cf");
  assert.equal(h.m.statements(UPDATE_EV).length, 1);
  assert.equal(card(h).data.mailCard?.n, 2);
});
