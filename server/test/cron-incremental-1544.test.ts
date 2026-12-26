import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CHANNEL, type Envelope, type GithubActivityItem } from "@hx-aioa/protocol";
import { ActivityStore } from "../src/github/activity";
import { dateIn } from "../src/github/heatmap";
import { GithubService } from "../src/github/service";
import { BOOT_BATCH, MailService } from "../src/mail/service";
import { EventStore } from "../src/store";
import { fakeD1 } from "./d1-fake";
import { memKv } from "./github-kv";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1544: 每天清理 cron 的两处整读改增量: 热力图只重扫有新动态的那几天, 邮件对账只看水位之后新撤回的; 结果与整扫整对一致

const TZ = "Asia/Shanghai";
const NOW = Date.parse("Fri 2026-12-25 7:00 PM UTC (UTC+00:00)");
const DAY = 24 * 3600_000;
const push = (id: string, ts: number, commits = 1): GithubActivityItem => ({ id, ts, kind: "push", repo: "a/b", title: "推送", url: "", commits });
const pr = (id: string, ts: number): GithubActivityItem => ({ id, ts, kind: "pr", repo: "a/b", title: "PR", url: "" });

function gh() {
  const m = meteredSql();
  const kv = memKv();
  const svc = new GithubService({} as never, m.sql, kv.storage, { sources: () => [] } as never).of("");
  return { m, kv, svc, acts: new ActivityStore(m.sql) };
}
const scanned = (m: ReturnType<typeof meteredSql>) => m.rowsRead(/json_extract\(body, '\$\.kind'\) = 'push'/);
const commitsOn = async (svc: ReturnType<typeof gh>["svc"], ts: number, now: number) => (await svc.heatmap(TZ, now)).map.days.find((x) => x.date === dateIn(ts, TZ))?.commits ?? 0;

test("热力图: 第一次自举只扫最近一段, 之后每天往前一段 (#23111); 有新动态只扫那几天; 扫完结果与逐天计数一致; 没新动态不扫", async () => {
  const a = gh();
  const old: GithubActivityItem[] = [];
  for (let d = 1; d <= 28; d++) for (let k = 0; k < 20; k++) old.push(k % 3 ? push(`p${d}-${k}`, NOW - d * DAY + k * 60_000) : pr(`r${d}-${k}`, NOW - d * DAY + k * 60_000));
  a.acts.add(old, NOW);
  await a.svc.refreshHeatmap(TZ, NOW, 0);
  const first = scanned(a.m);
  assert.ok(first > 0 && first < 28 * 13 * 0.4, `第一次不整扫, 只扫最近一段 (读 ${first} 行)`);
  // 第二天: 新来 3 条 (其中一条是昨天的晚到动态), 并改了一条 5 天前的提交数
  a.acts.add([push("n1", NOW + 2 * 3600_000, 2), push("n2", NOW - 20 * 3600_000), push("p5-1", NOW - 5 * DAY + 60_000, 9)], NOW + DAY);
  for (let day = 1; day <= 4; day++) {
    a.m.reset();
    await a.svc.refreshHeatmap(TZ, NOW + day * DAY, 0);
    const n = scanned(a.m);
    assert.ok(n < 28 * 13 * 0.6, `第 ${day} 天只扫一段 (加上有新动态的那几天) (读 ${n} 行)`);
  }
  for (let d = 2; d <= 27; d++) assert.equal(await commitsOn(a.svc, NOW - d * DAY, NOW + 4 * DAY), d === 5 ? 21 : 13, `${d} 天前`);
  assert.equal(await commitsOn(a.svc, NOW + 2 * 3600_000, NOW + 4 * DAY), 2);
  // 自举扫完, 没有新动态: 不扫
  a.m.reset();
  await a.svc.refreshHeatmap(TZ, NOW + 5 * DAY, 0);
  assert.equal(scanned(a.m), 0, "没新动态不扫");
});

test("热力图: 换时区, 动态表清空过 (rowid 回退) 都重新自举, 每次只扫一段", async () => {
  const a = gh();
  const items = Array.from({ length: 60 }, (_, i) => push(`p${i}`, NOW - (i % 20) * DAY));
  a.acts.add(items, NOW);
  await a.svc.refreshHeatmap(TZ, NOW, 0);
  a.m.reset();
  await a.svc.refreshHeatmap("UTC", NOW + DAY, 0);
  const n = scanned(a.m);
  assert.ok(n > 0 && n < 60, `换时区重新自举, 只扫最近一段 (读 ${n} 行)`);
  a.m.reset();
  await a.svc.refreshHeatmap("UTC", NOW + 2 * DAY, 0);
  assert.ok(scanned(a.m) > 0, "第二天往前扫一段");
  a.acts.clear();
  a.acts.add([push("x", NOW + 2 * DAY)], NOW + 2 * DAY);
  a.m.reset();
  await a.svc.refreshHeatmap("UTC", NOW + 3 * DAY, 0);
  assert.equal(scanned(a.m), 1, "清空后 rowid 回退, 重新自举 (表里只剩 1 条)");
});

type Row = { ev: string; ts: number };
function mail() {
  const m = meteredSql(memSql());
  const store = new EventStore(m.sql, (fn) => fn());
  const f = fakeD1();
  return { m, store, f, svc: new MailService(f.d1, m.sql) };
}
const mailEnv = (r: Row): Envelope => ({ id: r.ev, seq: 0, ts: r.ts, kind: "event", source: { id: "mail:x", name: "x", type: "email" }, channel: MAIL_CHANNEL, priority: "worth_reading", data: { title: "s", severity: "info", mail: { from: "f", to: "a", vendor: "V", category: "AI", via: "cf" } } }) as Envelope;
const indexed = (f: ReturnType<typeof fakeD1>) => (f.db.prepare("SELECT ev FROM aioa_mail ORDER BY ev").all() as { ev: string }[]).map((x) => x.ev);

test("邮件对账: 第一次整对; 之后只读水位之后的行, 撤回漏同步的索引行被删, 结果与整对一致", async () => {
  const c = mail();
  for (let i = 0; i < 300; i++) await c.svc.index(c.store.put(mailEnv({ ev: `m${i}`, ts: 1_000 + i })));
  assert.equal(await c.svc.reconcileDaily(NOW), 0, "第一次整对 (没有水位)");
  // 撤回两封但索引同步失败 (漏了 unindex), 再来一封新信
  for (const id of ["m3", "m250"]) {
    const ev = c.store.get(id)!;
    c.store.put({ ...ev, deleted: { mode: "delete", at: 5, seq: ev.seq } } as Envelope);
  }
  await c.svc.index(c.store.put(mailEnv({ ev: "m300", ts: 5_000 })));
  c.m.reset();
  assert.equal(await c.svc.reconcileDaily(NOW + DAY), 2);
  const read = c.m.rowsRead(/FROM ev/);
  assert.ok(read <= 5, `只读水位之后的行 (读 ${read} 行), 不读邮件群全部 id`);
  assert.deepEqual(indexed(c.f), Array.from({ length: 301 }, (_, i) => `m${i}`).filter((x) => x !== "m3" && x !== "m250").sort());
  // 对照整对: 没有别的要删
  assert.equal(await c.svc.reconcile(NOW + DAY), 0, "与整对一致");
  c.m.reset();
  assert.equal(await c.svc.reconcileDaily(NOW + 2 * DAY), 0, "没有新撤回");
  assert.ok(c.m.rowsRead(/FROM ev/) <= 1);
});

test("邮件对账自举 (#23111): 没有水位时不整读邮件群, 按索引每天对一页, 对完结果与整对一致", async () => {
  const c = mail();
  for (let i = 0; i < 1200; i++) await c.svc.index(c.store.put(mailEnv({ ev: `m${String(i).padStart(4, "0")}`, ts: 1_000 + i })));
  // 索引里有, 邮件群里没有 (删群残留, 漏同步): 整对会删
  for (const id of ["m0007", "m0600", "m1199"]) await c.svc.index(mailEnv({ ev: `${id}x`, ts: 9 }));
  c.m.reset();
  assert.equal(await c.svc.reconcileDaily(NOW), 1, "第一页 (前 500 条) 里只有 m0007x");
  const read = c.m.rowsRead(/FROM ev/);
  assert.ok(read <= BOOT_BATCH + 1, `一页按 id 读 (读 ${read} 行), 不整读邮件群`);
  assert.ok(c.m.rowsRead(/grp = \?1 AND topic IS NULL AND gone IS NULL UNION ALL/) === 0);
  assert.equal(await c.svc.reconcileDaily(NOW + DAY), 1);
  assert.equal(await c.svc.reconcileDaily(NOW + 2 * DAY), 1);
  c.m.reset();
  assert.equal(await c.svc.reconcileDaily(NOW + 3 * DAY), 0, "对完了, 只剩增量");
  assert.ok(c.m.rowsRead(/FROM ev/) <= 1);
  assert.equal(await c.svc.reconcile(NOW + 3 * DAY), 0, "与整对一致");
  assert.equal(indexed(c.f).length, 1200);
});
