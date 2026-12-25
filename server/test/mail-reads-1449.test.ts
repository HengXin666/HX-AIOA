import assert from "node:assert/strict";
import { after, test } from "node:test";
import { WakeLab, type MailProbe } from "./wake-harness";

// #1449 在真 workerd 上量收信入口 (rpc mailIn) 的 Hub 读行 (cursor.rowsRead, CF 计费口径)。
// 旧库: 4,098 封旧邮件, 8 个旧触发器, 工作流三张旧表, 53 个群。改前冷唤醒每封信整表读群资料 53 行,
// 迁移时 mail_conf / mail_fwd 各 DROP 2 次; 改后群资料单查 1 行, 每张旧表与触发器只 DROP 1 次, 之后的唤醒 0 条 DDL。
const TS = 1_800_000_000_000;
const MAILS = 4098;
const GROUPS = 52;
// ev 最近 n 条线上走边缘快照 (#1389, 冷实例读 1 行 MAX(seq) 再补新行); 量具每次唤醒是新进程, 快照不在, 这条不算进每封信
const TAIL = /FROM ev ORDER BY seq DESC LIMIT/;
// 改后实测: 冷唤醒每封 13 到 19 行, 热实例每封 7 到 9 行
const COLD_MAX = 24;
const WARM_MAX = 12;
const TRIGGERS = ["mail_facet_mi", "mail_facet_md", "mail_facet_mu_dec", "mail_facet_mu_inc", "mail_facet_ei", "mail_facet_ed", "mail_facet_eu_dec", "mail_facet_eu_inc"];
const lab = new WakeLab();
lab.bind = true;
after(() => lab.close());

const html = (i: number) => ({ from: "noreply@github.com", to: "me@x.io", subject: `s${i}`, html: `<div>hello ${i} ${"x".repeat(600)}</div>`, messageId: `<m${i}@x>`, ts: TS + i });
const read = (p: MailProbe, re?: RegExp) => p.hub.filter((r) => !re || re.test(r.stmt)).reduce((n, r) => n + r.r, 0);
const perMail = (p: MailProbe) => read(p) - read(p, TAIL);
const ddl = (p: MailProbe) => p.hub.filter((r) => /^\s*DROP\s/i.test(r.stmt));
const lines = (p: MailProbe) => [...p.hub].sort((a, b) => b.r - a.r).filter((r) => r.r).map((r) => `${r.r} x${r.n} ${r.stmt.slice(0, 90)}`).join("\n");
const chatMeta = /FROM chat_meta/;

test("旧库收信: 迁移只在第一封信跑一次, 每张旧表与触发器只 DROP 一次; 之后冷唤醒群资料读 1 行, 每封信读行有上限", async () => {
  await lab.wake();
  await lab.raw([
    "CREATE TABLE mail (ev TEXT PRIMARY KEY, ts INTEGER NOT NULL, account TEXT NOT NULL, vendor TEXT NOT NULL, frm TEXT NOT NULL, subj TEXT, cat TEXT)",
    "CREATE TABLE mail_conf (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
    "CREATE TABLE mail_fwd (dedupe TEXT PRIMARY KEY, ts INTEGER NOT NULL)",
    "CREATE TABLE mail_facet (col TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, m INTEGER NOT NULL, f TEXT NOT NULL, PRIMARY KEY (col, k)) WITHOUT ROWID",
    ...TRIGGERS.map((t, i) => `CREATE TRIGGER ${t} AFTER ${i % 2 ? "DELETE" : "INSERT"} ON ${i < 4 ? "mail" : "ev"} BEGIN SELECT 1; END`),
    "INSERT INTO mail_conf VALUES ('rules', '[]'), ('facet_v', '1')",
    "CREATE TABLE flow (id TEXT PRIMARY KEY, owner TEXT NOT NULL, channel TEXT NOT NULL, enabled INTEGER NOT NULL, keyword TEXT NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID",
    "CREATE TABLE flow_run (id TEXT PRIMARY KEY, flow TEXT NOT NULL, state TEXT NOT NULL, wait INTEGER NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID",
    "CREATE TABLE wf_run (key TEXT PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL, gateway TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, verdict TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID",
  ]);
  assert.deepEqual(await lab.seed(0, MAILS, MAILS), {});
  await lab.raw(Array.from({ length: GROUPS }, (_, i) => `INSERT INTO chat_meta (channel, body, rev) VALUES ('g${i}', '{"channel":"g${i}","title":"t${i}","updated":1}', ${i + 1})`));

  // 第一次唤醒: 第一封信搬旧邮件表 (并建邮件群, 写群资料要整表读一次), 第二封是热实例
  const [first, warm1] = await lab.mails([html(1), html(2)]);
  console.log(`迁移那封: Hub 读 ${read(first!)} 行\n${lines(first!)}`);
  assert.equal(read(first!, /FROM mail\b/), MAILS, "旧邮件整表读一次");
  const drops = ddl(first!);
  assert.deepEqual(drops.map((r) => r.n), drops.map(() => 1), "每条 DROP 只跑一次");
  assert.equal(drops.length, TRIGGERS.length + 4, drops.map((r) => r.stmt).join("\n"));
  for (const t of ["mail_conf", "mail_fwd", "mail_facet", "mail"]) assert.equal(drops.filter((r) => new RegExp(`DROP TABLE IF EXISTS ${t}$`).test(r.stmt)).length, 1, t);
  assert.ok(perMail(warm1!) <= WARM_MAX, lines(warm1!));

  // 之后的冷唤醒: 0 条 DDL, 0 行读旧表, 群资料只按邮件群单查 1 行
  for (const [n, batch] of [[3, 4], [5]].entries()) {
    const probes = await lab.mails(batch.map(html));
    const [cold, ...rest] = probes;
    console.log(`第 ${n + 2} 次唤醒冷收信: Hub 读 ${perMail(cold!)} 行 (不含 ev 尾巴), 群资料 ${read(cold!, chatMeta)} 行; 热 ${rest.map(perMail).join(", ")}`);
    for (const p of probes) assert.deepEqual(ddl(p), [], lines(p));
    for (const p of probes) assert.equal(read(p, /FROM (mail|flow|flow_run|wf_run)\b/), 0, lines(p));
    assert.equal(read(cold!, chatMeta), 1, lines(cold!));
    assert.ok(perMail(cold!) <= COLD_MAX, lines(cold!));
    for (const p of rest) assert.ok(perMail(p) <= WARM_MAX, lines(p));
  }
  const [left] = (await lab.raw(["SELECT name FROM sqlite_master WHERE name LIKE 'mail%' OR name IN ('flow', 'flow_run', 'wf_run')"])) as [unknown[]];
  assert.deepEqual(left, []);
});
