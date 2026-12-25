import assert from "node:assert/strict";
import { after, test } from "node:test";
import { WakeLab, type MailProbe } from "./wake-harness";

// #1408 在真 workerd 上量一封新 HTML 信的写行 (DO cursor.rowsWritten 与 D1 meta.rows_written, 都是 CF 计费口径, 含索引):
// 改前本机 workerd 量得 Hub 22 行 (ev 6, 文件登记 4, 文件完成 1, 引用 2, 邮件索引 upsert 连 4 个索引与 3 格计数触发器 9); 索引搬到 D1 后 13 行, 上限 14
const HUB_MAX = 14;
const TS = 1_800_000_000_000;
const lab = new WakeLab();
lab.bind = true;
after(() => lab.close());

const html = (i: number) => ({ from: "noreply@github.com", to: "me@x.io", subject: `s${i}`, html: `<div>hello ${i} ${"x".repeat(600)}</div>`, messageId: `<m${i}@x>`, ts: TS + i });
const hubW = (p: MailProbe) => p.hub.reduce((n, r) => n + r.w, 0);
const d1W = (p: MailProbe) => p.d1.reduce((n, r) => n + r.written, 0);
const lines = (p: MailProbe) => p.hub.filter((r) => r.w).map((r) => `${r.w} ${r.stmt.slice(0, 100)}`).join("\n");

test(`新 HTML 信: Hub 写 <= ${HUB_MAX} 行, 邮件表一行不碰; 原样重投 Hub 与 D1 都 0 写`, async () => {
  // 第一封建邮件群与 D1 表, 不算
  const [, fresh, again] = await lab.mails([html(0), html(1), html(1)]);
  console.log(`新信 Hub 写 ${hubW(fresh!)} 行:\n${lines(fresh!)}`);
  console.log(`新信 D1 写 ${d1W(fresh!)} 行, 读 ${fresh!.d1.reduce((n, r) => n + r.read, 0)} 行`);
  assert.ok(hubW(fresh!) <= HUB_MAX, lines(fresh!));
  assert.ok(!fresh!.hub.some((r) => /\bmail(_facet|_conf|_fwd)?\b/.test(r.stmt)), "Hub 不碰邮件表");
  assert.ok(d1W(fresh!) > 0, "索引进了 D1");
  assert.equal(again!.id, fresh!.id);
  assert.equal(hubW(again!), 0, lines(again!));
  assert.equal(d1W(again!), 0);
});

test("旧库: 第一次用到邮件插件时把 Hub 的邮件表搬进真 D1 并删掉, 之后 Hub 不再有 mail 表", async () => {
  const old = new WakeLab();
  old.bind = true;
  try {
    await old.wake();
    await old.raw([
      "CREATE TABLE mail (ev TEXT PRIMARY KEY, ts INTEGER NOT NULL, account TEXT NOT NULL, vendor TEXT NOT NULL, frm TEXT NOT NULL, subj TEXT, cat TEXT)",
      "CREATE TABLE mail_conf (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
      "CREATE TABLE mail_fwd (dedupe TEXT PRIMARY KEY, ts INTEGER NOT NULL)",
      "CREATE TABLE mail_facet (col TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, m INTEGER NOT NULL, f TEXT NOT NULL, PRIMARY KEY (col, k)) WITHOUT ROWID",
      "CREATE TRIGGER mail_facet_ei AFTER INSERT ON ev BEGIN SELECT 1; END",
      "INSERT INTO mail_conf VALUES ('rules', '[]'), ('facet_v', '1')",
    ]);
    assert.deepEqual(await old.seed(0, 500, 500), {});
    const [p] = await old.mails([html(1)]);
    const copied = p!.d1.filter((r) => r.written > 0).reduce((n, r) => n + r.written, 0);
    console.log(`迁移 500 封 + 新信: D1 写 ${copied} 行, 读 ${p!.d1.reduce((n, r) => n + r.read, 0)} 行; Hub 读 ${p!.hub.reduce((n, r) => n + r.r, 0)} 行`);
    assert.ok(copied >= 500 * 5, `${copied}`);
    const [tabs] = (await old.raw(["SELECT name FROM sqlite_master WHERE name LIKE 'mail%'"])) as [unknown[]];
    assert.deepEqual(tabs, []);
  } finally {
    old.close();
  }
});
