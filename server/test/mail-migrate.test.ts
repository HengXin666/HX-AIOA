import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CHANNEL, type Envelope } from "@hx-aioa/protocol";
import { MailService } from "../src/mail/service";
import { columnsOf } from "../src/schema";
import { EventStore } from "../src/store";
import { fakeD1 } from "./d1-fake";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// 旧版 Hub 里的邮件表一次性搬进 D1 (#1408): 只搬还在的信, 计数按搬过去的行重算, 设置去掉旧标记, 搬完删 Hub 的表与触发器; 重跑一行不写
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

test("迁移: 还在的信全进 D1, 计数与旧口径一致, 设置与转发记录照搬, Hub 旧表与触发器删掉; 再起一个实例只读一次 pragma", async () => {
  const { hub } = oldHub();
  const f = fakeD1();
  const svc = new MailService(f.d1, hub);
  await svc.init();
  const rep = svc.migrated!;
  const alive = N - N / 10;
  assert.equal(rep.mails, alive);
  assert.deepEqual([rep.conf, rep.fwd], [2, 2]);
  console.log(`迁移 ${alive} 封: Hub 读约 ${rep.hubRead} 行 (1 + 2 x 信 + 设置 + 转发), D1 ${rep.d1Statements} 条语句, D1 写 ${f.written()} 行 (信 x 5 + 计数格 + 设置 + 转发)`);
  assert.equal(f.written(), alive * 5 + (3 + 7 + 5) + 2 + 2);
  assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM aioa_mail").get() as { n: number }).n, alive);
  const facets = await svc.facets();
  assert.equal(facets.vendors.reduce((n, x) => n + x.count, 0), alive);
  assert.ok(facets.vendors.some((v) => v.key === "v'3"), "单引号原样");
  // 没有分类的旧行按发件人补, 没有主题的记空串
  assert.ok(facets.categories.some((c) => c.key === "其他"));
  assert.equal((f.db.prepare("SELECT subj FROM aioa_mail WHERE ev = 'm1'").get() as { subj: string }).subj, "it's");
  assert.deepEqual(svc.getConf("prefs", null), { images: "all", senders: {} });
  assert.equal(svc.getConf("relay_fixed", "no"), "no", "旧标记不搬");
  assert.equal(await svc.forwarded("d1"), true);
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
