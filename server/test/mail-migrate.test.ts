import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CHANNEL, type Envelope } from "@hx-aioa/protocol";
import { lit } from "../src/mail/d1";
import { FAIL_KEY, inserts, migrateHubMail } from "../src/mail/migrate";
import { MailService } from "../src/mail/service";
import { columnsOf } from "../src/schema";
import { EventStore } from "../src/store";
import { fakeD1 } from "./d1-fake";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// 旧版 Hub 里的邮件表一次性搬进 D1 (#1408): 旧行整表搬 (不联 ev, 已删的由对账清), 计数按搬过去的行重算, 设置去掉旧标记, 搬完删 Hub 的表与触发器; 重跑一行不写
const N = 1200;
const OLD_SCHEMA = [
  "CREATE TABLE mail (ev TEXT PRIMARY KEY, ts INTEGER NOT NULL, account TEXT NOT NULL, vendor TEXT NOT NULL, frm TEXT NOT NULL, subj TEXT, cat TEXT)",
  "CREATE INDEX mail_ts ON mail (ts)",
  "CREATE TABLE mail_conf (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
  "CREATE TABLE mail_fwd (dedupe TEXT PRIMARY KEY, ts INTEGER NOT NULL)",
  "CREATE TABLE mail_facet (col TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, m INTEGER NOT NULL, f TEXT NOT NULL, PRIMARY KEY (col, k)) WITHOUT ROWID",
  "CREATE TRIGGER mail_facet_mi AFTER INSERT ON mail BEGIN SELECT 1; END",
  "CREATE TRIGGER mail_facet_ei AFTER INSERT ON ev BEGIN SELECT 1; END",
];

function oldHub() {
  const hub = memSql();
  const store = new EventStore(hub, (fn) => fn());
  for (const q of OLD_SCHEMA) hub.exec(q);
  for (let i = 0; i < N; i++) {
    const gone = i % 10 === 0;
    const e = { id: `m${i}`, seq: 0, ts: 1000 + i, kind: "event", source: { id: "mail:x", name: "x" }, channel: MAIL_CHANNEL, priority: "worth_reading", data: { title: "t", severity: "info" } } as Envelope;
    if (gone) e.deleted = { mode: "delete", at: 5, seq: 0 };
    store.put(e);
    hub.exec("INSERT INTO mail VALUES (?, ?, ?, ?, ?, ?, ?)", `m${i}`, 1000 + i, `a${i % 3}`, `v'${i % 7}`, `f${i}@x`, i % 2 ? "it's" : null, i % 5 ? `c${i % 4}` : null);
  }
  // 删了消息还留着索引行的 (旧版每天 prune 才清)
  hub.exec("INSERT INTO mail VALUES ('orphan', 1, 'a', 'v', 'f', 's', 'c')");
  for (const [k, v] of [["prefs", '{"images":"all","senders":{}}'], ["rules", "[]"], ["relay_fixed", "true"], ["facet_v", "1"]]) hub.exec("INSERT INTO mail_conf VALUES (?, ?)", k, v);
  hub.exec("INSERT INTO mail_fwd VALUES ('d1', 7), ('d2', 8)");
  return { hub, store };
}

test("迁移: 旧行全进 D1, 对账后计数与还在的信一致, 设置与转发记录照搬, Hub 旧表与触发器删掉; 再起一个实例只读一次 pragma", async () => {
  const { hub } = oldHub();
  const f = fakeD1();
  const svc = new MailService(f.d1, hub);
  await svc.init();
  const rep = svc.migrated!;
  const alive = N - N / 10;
  // 已删的信与孤儿行也搬, 等每日对账删
  assert.equal(rep.mails, N + 1);
  assert.deepEqual([rep.conf, rep.fwd], [2, 2]);
  assert.equal(rep.hubRead, 1 + N + 1 + 2 + 2);
  console.log(`迁移 ${N + 1} 行: Hub 读约 ${rep.hubRead} 行 (1 + 信 + 设置 + 转发), D1 ${rep.d1Statements} 条语句, D1 写 ${f.written()} 行 (信 x 5 + 计数格 + 设置 + 转发)`);
  // 计数格: 3 账号 + 7 厂商 + 5 分类, 孤儿行再多 3 格
  assert.equal(f.written(), (N + 1) * 5 + (3 + 7 + 5 + 3) + 2 + 2);
  assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM aioa_mail").get() as { n: number }).n, N + 1);
  assert.equal(await svc.forwarded("d1"), true);
  // 对账删掉已删的信与孤儿行 (顺带清掉过期转发记录)
  await svc.reconcile();
  assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM aioa_mail").get() as { n: number }).n, alive);
  const facets = await svc.facets();
  assert.equal(facets.vendors.reduce((n, x) => n + x.count, 0), alive);
  assert.ok(facets.vendors.some((v) => v.key === "v'3"), "单引号原样");
  // 没有分类的旧行按发件人补, 没有主题的记空串
  assert.ok(facets.categories.some((c) => c.key === "其他"));
  assert.equal((f.db.prepare("SELECT subj FROM aioa_mail WHERE ev = 'm1'").get() as { subj: string }).subj, "it's");
  assert.deepEqual(svc.getConf("prefs", null), { images: "all", senders: {} });
  assert.equal(svc.getConf("relay_fixed", "no"), "no", "旧标记不搬");
  for (const t of ["mail", "mail_conf", "mail_fwd", "mail_facet"]) assert.equal(columnsOf(hub, t).size, 0, `${t} 已删`);
  assert.equal(hub.exec("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'").toArray()[0]!.n, 0);
  // 重跑: 只读一次 pragma, Hub 0 写, D1 不再搬
  const m = meteredSql(hub);
  f.reset();
  const again = new MailService(f.d1, m.sql);
  await again.init();
  assert.equal(again.migrated, null);
  assert.deepEqual(m.log.map((s) => s.q), ["SELECT name FROM pragma_table_info(?)"]);
  assert.equal(m.rowsWritten(), 0);
  assert.equal(f.written(), 0);
});

test("迁移: 没绑 D1 时不动 Hub 的旧表", async () => {
  const { hub } = oldHub();
  const svc = new MailService(undefined, hub);
  await svc.init();
  assert.ok(columnsOf(hub, "mail").size > 0);
});

// 根因 (#1408 后续): 旧版按 JS 字符数切 INSERT, 中文主题一字 3 字节, 真 D1 超 100 KB 拒收, 旧表删不掉, 每封信 init 都联 ev 全表重读 2N 行
const CN = 4098;
const SUBJ = "您的验证码是".padEnd(40, "验证码请勿泄露");

function cnHub() {
  const hub = memSql();
  new EventStore(hub, (fn) => fn());
  for (const q of OLD_SCHEMA) hub.exec(q);
  for (let i = 0; i < CN; i++) hub.exec("INSERT INTO mail VALUES (?, ?, ?, ?, ?, ?, ?)", `m${i}`, 1000 + i, "me@x.cn", "阿里云", `no-reply${i}@aliyun.com`, `${SUBJ}${i}`, "验证码");
  for (const [k, v] of [["prefs", "{}"], ["rules", "[]"]]) hub.exec("INSERT INTO mail_conf VALUES (?, ?)", k, v);
  hub.exec("INSERT INTO mail_fwd VALUES ('d1', 7), ('d2', 8)");
  return hub;
}

test("迁移: 中文主题超 100KB 不再每封信重跑全表", async () => {
  // 修前: 按字符数切出的语句字节数超 100 KB; 修后按字节切都在 90 KB 内
  const head = "INSERT OR REPLACE INTO aioa_mail (ev, ts, account, vendor, frm, subj, cat) VALUES";
  const tuples = Array.from({ length: CN }, (_, i) => `(${[`m${i}`, 1000 + i, "me@x.cn", "阿里云", `no-reply${i}@aliyun.com`, `${SUBJ}${i}`, "验证码"].map(lit).join(", ")})`);
  const naive: string[] = [];
  for (let cur: string[] = [], size = head.length, i = 0; i <= tuples.length; i++) {
    const t = tuples[i];
    if (cur.length && (t === undefined || size + t.length + 2 > 90_000)) (naive.push(`${head} ${cur.join(", ")}`), (cur = []), (size = head.length));
    if (t !== undefined) (cur.push(t), (size += t.length + 2));
  }
  const maxOf = (list: string[]) => Math.max(...list.map((q) => Buffer.byteLength(q, "utf8")));
  const fixed = inserts(head, tuples);
  console.log(`切块: 旧按字符 ${naive.length} 条, 最大 ${maxOf(naive)} 字节; 新按字节 ${fixed.length} 条, 最大 ${maxOf(fixed)} 字节`);
  assert.ok(maxOf(naive) > 100_000, "旧切法超 D1 上限");
  assert.ok(maxOf(fixed) <= 90_000);

  // (a) 带 100 KB 上限的 D1 一次搬完, Hub 读 = 信 + 设置 + 转发 + 几次 pragma, 不联 ev (< 2N)
  const hub = cnHub();
  const f = fakeD1();
  const m = meteredSql(hub);
  await new MailService(f.d1, m.sql).init();
  const first = m.rowsRead();
  console.log(`首次迁移 ${CN} 封: Hub 读 ${first} 行 (其中旧信表 ${m.rowsRead(/FROM mail$/)} 行), D1 ${f.statements()} 条语句`);
  assert.equal(m.rowsRead(/FROM mail$/), CN);
  assert.ok(first < 2 * CN && first < CN + 2 + 2 + 20, `Hub 读 ${first}`);
  assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM aioa_mail").get() as { n: number }).n, CN);
  assert.equal(columnsOf(hub, "mail").size, 0);
  // (b) 再起一个实例: 只读一次 pragma, 0 行旧信
  m.reset();
  await new MailService(f.d1, m.sql).init();
  console.log(`第二个实例: Hub 读 ${m.statements().length} 条语句 ${m.rowsRead()} 行`);
  assert.deepEqual(m.log.map((s) => s.q), ["SELECT name FROM pragma_table_info(?)"]);

  // (c) D1 一直拒收: 首次读 N 行后记失败, 6 小时内别的实例不再扫旧表, init 不抛, 设置照样可用
  const bad = cnHub();
  const fb = fakeD1({ maxStmtBytes: 1000 });
  const mb = meteredSql(bad);
  const err = console.error;
  console.error = () => {};
  try {
    const s1 = new MailService(fb.d1, mb.sql);
    await s1.init();
    const r1 = mb.rowsRead(/FROM mail$/);
    assert.equal(r1, CN);
    assert.equal(s1.migrated, null);
    assert.deepEqual(s1.getConf("rules", null), [], "设置先搬好");
    assert.equal(columnsOf(bad, "mail_conf").size + columnsOf(bad, "mail_fwd").size, 0, "设置与转发旧表已删");
    assert.ok(columnsOf(bad, "mail").size > 0, "信的旧表留着");
    mb.reset();
    const s2 = new MailService(fb.d1, mb.sql);
    await s2.init();
    const rows = mb.rowsRead(/ev_meta|FROM mail$/);
    console.log(`D1 拒收: 首次读旧信 ${r1} 行; 6 小时内第二个实例读旧信 ${mb.rowsRead(/FROM mail$/)} 行, 标记 ${rows} 行, 共 ${mb.statements().length} 条语句`);
    assert.equal(mb.rowsRead(/FROM mail$/), 0);
    assert.ok(rows <= 1);
  } finally {
    console.error = err;
  }
  // 过了 6 小时用正常的 D1 重试: 搬完删标记
  const fine = fakeD1();
  await fine.d1.batch([]);
  const rep = await migrateHubMail(bad, new MailService(fine.d1, bad).d1, Date.now() + 7 * 3_600_000);
  assert.equal(rep?.mails, CN);
  assert.equal(bad.exec("SELECT COUNT(*) AS n FROM ev_meta WHERE k = ?", FAIL_KEY).toArray()[0]!.n, 0);
});
