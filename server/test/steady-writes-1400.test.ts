import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_ACTIVE_STEP_MS, MAIL_CHANNEL, type MailInput } from "@hx-aioa/protocol";
import { flushActive, touchAgent } from "../src/api-presence";
import { AGENT_ACTIVE_PERSIST_MS, METRIC_PERSIST_MS } from "../src/constants";
import { CTX_USED_GAP_MS, CTX_USED_PERSIST_MS } from "../src/ctx/constants";
import { CtxStore, type GrantReq } from "../src/ctx/store";
import { FileStore } from "../src/files/store";
import { mailIn } from "../src/mail/ingest";
import { MetricRouter } from "../src/metrics";
import { Pipeline } from "../src/pipeline";
import { ownerView } from "../src/room-access";
import { SenderStore } from "../src/senders";
import { OWNER_UID, chatCore } from "./chat-core";
import { fakeD1 } from "./d1-fake";
import { attachMail } from "./mail-host";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1400 稳态写: 没变就不重写, 派生的最近活跃 / 最近使用时间只留内存, 低频落库。
// 一封新 HTML 信在 Hub 同款管线 (Pipeline 带 FileStore 与 SenderStore, files.track 会跑) 里写 5 条语句 (邮件群首封建群再加 chat_meta 1 条):
//   file INSERT 1 (R2 原文登记) + file done UPDATE 1 + file refs+1 1 + ev DELETE 1 (按 id, 新信删 0 行) + ev INSERT 1; 邮件索引在 D1 (#1408), Hub 不写。
// 同一 Message-ID 原样重投: 改前 3 条 (ev 删 + 插换新 seq, mail 索引 upsert), 改后 Hub 0 条, D1 0 条。
const H = 3_600_000;
const STEP = 2 * 60_000;
const WRITE = /^\s*(INSERT|UPDATE|DELETE|REPLACE)/i;

test("外接令牌最近使用: 5 小时每 2 分钟用一次, 令牌行 0 次重写, 快照最多每小时一次, 重新唤醒读到快照里的 used (#1400)", async () => {
  const m = meteredSql(memSql());
  const s = new CtxStore(m.sql);
  const t0 = 1_800_000_000_000;
  const req: GrantReq = { kind: "local", name: "A", scope: { kind: "room", channel: "1001" }, perms: ["read", "send"], ttlMs: 90 * 24 * H };
  const { grant, token } = await s.issue("u1", req, t0);
  s.join(s.grant(grant.id)!, t0);
  // 第一次用: 行里 used 为空, 落一次
  await s.bySecret(token, "cli", t0);
  assert.equal(s.grant(grant.id)?.used, t0);
  m.reset();
  let now = t0;
  const end = t0 + 5 * H;
  while ((now += STEP) <= end) assert.ok(await s.bySecret(token, "cli", now));
  assert.equal(m.statements(/^\s*UPDATE ctx_grant/i).length, 0, "改前每 10 分钟一次: 5h × 6 = 30 次令牌行重写");
  const snaps = m.statements(/INSERT INTO ctx_snap/).length;
  assert.ok(snaps <= 5, `快照写 ${snaps} 次`);
  const used = s.grant(grant.id)!.used!;
  assert.ok(end - used <= CTX_USED_GAP_MS, "内存里的 used 按 10 分钟走");
  // 重新唤醒: 读快照, 第一次用到时对一次库; 行里的 used 比快照旧, 取快照的
  const snapUsed = (JSON.parse(m.base.exec<{ v: string }>("SELECT v FROM ctx_snap").toArray()[0]!.v) as { rows: [string, { used?: number }][] }).rows[0]![1].used!;
  const rowUsed = (JSON.parse(m.base.exec<{ body: string }>("SELECT body FROM ctx_grant").toArray()[0]!.body) as { used?: number }).used!;
  assert.ok(rowUsed < snapUsed, "行比快照旧");
  const s2 = new CtxStore(m.sql);
  m.reset();
  const g2 = await s2.bySecret(token, "cli", snapUsed + CTX_USED_GAP_MS + 1);
  assert.equal(m.statements(/^\s*UPDATE ctx_grant/i).length, 0);
  assert.ok((g2?.used ?? 0) >= snapUsed);
  assert.ok((s2.grant(grant.id)?.used ?? 0) >= snapUsed, "合并后不退回行里旧的 used");
  // 行里已有 used 的不再每 6 小时重写 (#1982): 快照每小时并进
  m.reset();
  await s2.bySecret(token, "cli", rowUsed + CTX_USED_PERSIST_MS + 1);
  assert.equal(m.statements(/^\s*UPDATE ctx_grant/i).length, 0);
});

test("Key Agent 活跃: 5 小时每 2 分钟一动 + 每 30 分钟 flush, 群资料只写首次 1 次; 视图看到最新; 新密钥首用立刻落库 (#1400 #201)", () => {
  const m = meteredSql(memSql());
  const t = chatCore([], m.sql);
  const CH = "1001";
  const t0 = 1_800_000_000_000;
  t.chats.replaceChat({ channel: CH, updated: 1, agents: [{ keyId: "k1", sourceId: "s1", name: "巡群", reads: [], created: 1 }] });
  m.reset();
  let now = t0;
  touchAgent(t.core, "k1", now);
  const first = m.statements(/chat_meta/).filter((x) => WRITE.test(x.q)).length;
  assert.ok(first >= 1, "第一次用到立刻落库");
  assert.equal(t.chats.chat(CH)?.agents?.[0]?.active, t0);
  m.reset();
  const rev = t.chats.rev();
  for (let i = 1; now < t0 + 5 * H; i++) {
    now += STEP;
    touchAgent(t.core, "k1", now);
    if (i % 15 === 0) flushActive(t.core);
  }
  // 改前: touchAgent 每 30 分钟落一次 + flush 每轮补写, 5h 内约 10 到 20 条
  assert.equal(m.statements(WRITE).length, 0, "首次之后 5 小时 0 写");
  assert.equal(t.chats.rev(), rev, "不推版本, 各端不重拉");
  assert.equal(ownerView(t.core, t.chats.chat(CH)!).agents?.[0]?.active, now, "视图合进内存值");
  // 库里旧于 6 小时才落
  now = t0 + AGENT_ACTIVE_PERSIST_MS;
  touchAgent(t.core, "k1", now);
  assert.equal(t.chats.chat(CH)?.agents?.[0]?.active, now);
  // 重新接入 (rotated 晚于库里 active): 新密钥第一次被用立刻落库
  t.chats.replaceChat({ ...t.chats.chat(CH)!, agents: [{ ...t.chats.chat(CH)!.agents![0]!, keyId: "k2", rotated: now + 1 }] });
  const later = now + AGENT_ACTIVE_STEP_MS;
  touchAgent(t.core, "k2", later);
  assert.equal(t.chats.chat(CH)?.agents?.[0]?.active, later);
  // flush 也认: 新密钥只在内存时 cron 补上
  t.chats.replaceChat({ ...t.chats.chat(CH)!, agents: [{ ...t.chats.chat(CH)!.agents![0]!, keyId: "k3", rotated: later + 1 }] });
  t.chats.active.set("k3", later + 2);
  assert.equal(flushActive(t.core), 1);
  assert.equal(t.chats.chat(CH)?.agents?.[0]?.active, later + 2);
});

test("指标最新值: 30 分钟每 10 秒一个点, metric_latest 最多写 2 次 (#1400)", () => {
  const m = meteredSql(memSql());
  const r = new MetricRouter(() => [], m.sql);
  m.reset();
  const t0 = 1_800_000_000_000;
  for (let ts = t0; ts <= t0 + METRIC_PERSIST_MS; ts += 10_000) r.relay({ t: "metric", subject: "host:a", points: [{ ts, values: { cpu: 1 } }] });
  const n = m.statements(/metric_latest/).filter((x) => WRITE.test(x.q)).length;
  assert.ok(n >= 1 && n <= 2, `写了 ${n} 次 (改前每 5 分钟: 7 次)`);
});

/** Hub 同款: Pipeline 带 FileStore (假 R2) 与 SenderStore, 邮件索引与设置都挂上。 */
function mailHarness() {
  const m = meteredSql(memSql());
  const t = chatCore([], m.sql);
  const r2 = new Map<string, unknown>();
  const bucket = { put: async (k: string, b: string) => (r2.set(k, b), { size: b.length }), get: async () => null, delete: async (k: string) => void r2.delete(k) } as never;
  const config = { settings: async () => ({}), rules: async () => [], tz: async () => "UTC" };
  const files = new FileStore(m.sql, bucket, undefined);
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never, files, new SenderStore(m.sql));
  Object.assign(t.core, { files, config, pipeline });
  const f = fakeD1();
  const mail = attachMail(t.core, m.sql, OWNER_UID, f.d1);
  return { m, t, r2, f, mail };
}

const TS = 1_800_000_000_000;
const html = (i: number, extra = {}): MailInput => ({ from: "noreply@github.com", to: "me@x.io", subject: `s${i}`, html: `<div>hello ${i} ${"x".repeat(600)}</div>`, messageId: `<m${i}@x>`, ts: TS + i, ...extra });
const otp = (): MailInput => ({ from: "a@b.com", to: "me@x.io", subject: "Your verification code", text: "Code: 482913", messageId: "<o1@x>", ts: TS });

test("邮件原样重投: 0 条写语句; 带验证码的重投与改了内容的重投照旧写 (#1400)", async () => {
  const { m, t, r2, f } = mailHarness();
  await mailIn(t.core, html(0), "cf");
  m.reset();
  f.reset();
  const a = await mailIn(t.core, html(1), "cf");
  const perNew = m.statements(WRITE).length;
  assert.equal(perNew, 3, "邮件群已在时一封新 HTML 信 3 条写 (#1884: 正文文件建行, 传完, 引用合成一条)");
  assert.equal(m.statements(/\bmail(_facet|_conf|_fwd)?\b/).length, 0, "Hub 不再碰邮件表");
  assert.equal(f.written(), 8, "D1: 索引 1 行 + 4 个索引 + 3 格计数");
  assert.equal(r2.size, 2);
  m.reset();
  f.reset();
  const b = await mailIn(t.core, html(1), "cf");
  assert.deepEqual(m.statements(WRITE).map((x) => x.q), [], "原样重投 0 写");
  assert.equal(f.written(), 0, "D1 也 0 写");
  assert.equal(r2.size, 2, "原文不再存");
  assert.deepEqual(b, { id: a.id, delivered: 1, channel: a.channel ?? MAIL_CHANNEL });
  // 验证码信: 重投照旧写 (需我处理, 规则与提醒照旧)
  await mailIn(t.core, otp(), "cf");
  m.reset();
  await mailIn(t.core, otp(), "cf");
  assert.ok(m.statements(WRITE).length > 0, "验证码重投照旧写");
  // 改了内容: 照旧重写, 原文文件沿用
  m.reset();
  await mailIn(t.core, html(1, { subject: "改了" }), "cf");
  assert.ok(m.statements(/^\s*INSERT INTO ev\b/i).length >= 1, "内容变了照旧写");
  assert.equal(t.store.get(a.id)?.kind === "event" && t.store.get(a.id)?.data.title, "改了");
  assert.equal(r2.size, 2);
  // 没有发信时间 (每次 ts 不同) 的重投照旧写
  m.reset();
  await mailIn(t.core, { ...html(1), ts: undefined }, "cf");
  assert.ok(m.statements(WRITE).length > 0);
});

test("邮件重投: 冒充的信不走免写 (#1400)", async () => {
  const { m, t } = mailHarness();
  await mailIn(t.core, html(2, { spoof: true }), "cf");
  m.reset();
  await mailIn(t.core, html(2, { spoof: true }), "cf");
  assert.ok(m.statements(WRITE).length > 0, "冒充的照旧写");
});
