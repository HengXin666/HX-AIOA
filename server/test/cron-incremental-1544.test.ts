import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CHANNEL, type Envelope, type GithubActivityItem } from "@hx-aioa/protocol";
import { ActivityStore } from "../src/github/activity";
import { dateIn } from "../src/github/heatmap";
import { GithubService } from "../src/github/service";
import { MailService } from "../src/mail/service";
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

test("热力图: 第一次整扫; 之后只扫有新动态的那几天, 结果与整扫一致; 没新动态不扫", async () => {
  const a = gh();
  const b = gh();
  const old: GithubActivityItem[] = [];
  for (let d = 1; d <= 28; d++) for (let k = 0; k < 20; k++) old.push(k % 3 ? push(`p${d}-${k}`, NOW - d * DAY + k * 60_000) : pr(`r${d}-${k}`, NOW - d * DAY + k * 60_000));
  a.acts.add(old, NOW);
  b.acts.add(old, NOW);
  await a.svc.refreshHeatmap(TZ, NOW, 0);
  assert.ok(scanned(a.m) >= 28 * 13, "第一次整扫");
  // 第二天: 新来 3 条 (其中一条是昨天的晚到动态), 并改了一条 5 天前的提交数
  const late: GithubActivityItem[] = [push("n1", NOW + 2 * 3600_000, 2), push("n2", NOW - 20 * 3600_000), push("p5-1", NOW - 5 * DAY + 60_000, 9)];
  a.acts.add(late, NOW + DAY);
  b.acts.add(late, NOW + DAY);
  a.m.reset();
  await a.svc.refreshHeatmap(TZ, NOW + DAY, 0);
  const inc = scanned(a.m);
  assert.ok(inc < 28 * 13 * 0.3, `只扫有新动态的那几天 (读 ${inc} 行)`);
  // 对照: 没有水位 (清掉状态) 整扫
  await b.kv.storage.delete("githubHeatState");
  await b.svc.refreshHeatmap(TZ, NOW + DAY, 0);
  for (const ts of [NOW + 2 * 3600_000, NOW - 20 * 3600_000, NOW - 5 * DAY, NOW - 10 * DAY]) assert.equal(await commitsOn(a.svc, ts, NOW + DAY), await commitsOn(b.svc, ts, NOW + DAY), dateIn(ts, TZ));
  assert.equal(await commitsOn(a.svc, NOW - 5 * DAY, NOW + DAY), 21, "改过的旧动态挪到水位之后, 那一天也重算 (12 条各 1 + 改成 9)");
  // 第三天没有新动态: 不扫
  a.m.reset();
  await a.svc.refreshHeatmap(TZ, NOW + 2 * DAY, 0);
  assert.equal(scanned(a.m), 0, "没新动态不扫");
});

test("热力图: 换时区, 动态表清空过 (rowid 回退) 都整扫", async () => {
  const a = gh();
  const items = Array.from({ length: 60 }, (_, i) => push(`p${i}`, NOW - (i % 20) * DAY));
  a.acts.add(items, NOW);
  await a.svc.refreshHeatmap(TZ, NOW, 0);
  a.m.reset();
  await a.svc.refreshHeatmap("UTC", NOW + DAY, 0);
  assert.equal(scanned(a.m), 60, "换时区整扫");
  a.acts.clear();
  a.acts.add([push("x", NOW + DAY)], NOW + DAY);
  a.m.reset();
  await a.svc.refreshHeatmap("UTC", NOW + 2 * DAY, 0);
  assert.equal(scanned(a.m), 1, "清空后 rowid 回退, 整扫 (表里只剩 1 条)");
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
