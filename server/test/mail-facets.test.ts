import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CHANNEL, type Envelope, type MailFacet, type MailFacets } from "@hx-aioa/protocol";
import { MailService, rowOf } from "../src/mail/service";
import { EventStore } from "../src/store";
import { fakeD1 } from "./d1-fake";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// 邮件索引与筛选计数在 D1 (#1408): 随机增删改清之后, D1 的计数与 "邮件群里还在的信" 上的旧 GROUP BY 口径逐步一致
const OTHER = "g";
const COLS = ["vendor", "account", "cat"] as const;
type Col = (typeof COLS)[number];
type Row = { ev: string; ts: number; account: string; vendor: string; frm: string; subj: string; cat: string };

function setup() {
  const hub = memSql();
  const store = new EventStore(hub, (fn) => fn());
  const f = fakeD1();
  return { hub, store, f, svc: new MailService(f.d1, hub) };
}
type Ctx = ReturnType<typeof setup>;

function mailEnv(r: Row, channel = MAIL_CHANNEL): Envelope {
  return { id: r.ev, seq: 0, ts: r.ts, kind: "event", source: { id: "mail:x", name: "x", type: "email" }, channel, priority: "worth_reading", data: { title: r.subj, severity: "info", mail: { from: r.frm, to: r.account, vendor: r.vendor, category: r.cat, via: "cf" } } } as Envelope;
}

// 旧口径: 邮件群里还在的信按列 GROUP BY (个数, 最近时间, 最近那封的发件人)
function reference(store: EventStore, hub: SqlStorage): MailFacets {
  const alive = hub.exec<{ id: string }>("SELECT id FROM ev WHERE grp = ? AND gone IS NULL", MAIL_CHANNEL).toArray().flatMap((r) => rowOf(store.get(r.id)!) ?? []);
  const one = (col: Col): MailFacet[] => {
    const by = new Map<string, MailFacet>();
    for (const r of alive) {
      const cur = by.get(r[col]);
      if (!cur) by.set(r[col], { key: r[col], count: 1, last: r.ts, from: r.frm });
      else by.set(r[col], { key: r[col], count: cur.count + 1, last: Math.max(cur.last, r.ts), from: r.ts > cur.last ? r.frm : cur.from });
    }
    return [...by.values()];
  };
  return { vendors: one("vendor"), accounts: one("account"), categories: one("cat") };
}

const byKey = (l: MailFacet[]) => [...l].sort((a, b) => a.key.localeCompare(b.key));
const norm = (f: MailFacets) => ({ vendors: byKey(f.vendors), accounts: byKey(f.accounts), categories: byKey(f.categories) });
const sortedByLast = (l: MailFacet[]) => l.every((x, i) => i === 0 || l[i - 1]!.last >= x.last);

async function check(c: Ctx, step: string): Promise<void> {
  const got = await c.svc.facets();
  assert.deepEqual(norm(got), norm(reference(c.store, c.hub)), step);
  assert.ok(sortedByLast(got.vendors) && sortedByLast(got.accounts) && sortedByLast(got.categories), `${step}: 按最近时间倒序`);
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("增量计数: 随机新信, 重投覆盖, 删信, 清空, 删群, 清墓碑, 对账后与旧 GROUP BY 逐步一致", async () => {
  const c = setup();
  const r = rng(1234);
  const pick = <T>(l: readonly T[]) => l[Math.floor(r() * l.length)]!;
  const used = new Set<number>();
  const ts = () => {
    let t = 0;
    while (!t || used.has(t)) t = 1_000_000 + Math.floor(r() * 1e9);
    used.add(t);
    return t;
  };
  const vendors = ["GitHub", "GPT", "AWS", "Notion", "x.com"];
  const accounts = ["a@x", "b@x", ""];
  const cats = ["开发", "AI", "其他"];
  const row = (ev: string): Row => ({ ev, ts: ts(), account: pick(accounts), vendor: pick(vendors), frm: `f${Math.floor(r() * 1e6)}@x`, subj: "Hi", cat: pick(cats) });
  const live = new Map<string, Row>();
  let n = 0;
  // 内核写 ev 之后切面写索引, 与 ingest.mail 的顺序一致
  const deliver = async (m: Row) => {
    await c.svc.index(c.store.put(mailEnv(m)));
    live.set(m.ev, m);
  };
  for (let step = 0; step < 500; step++) {
    const op = step < 40 ? 0 : Math.floor(r() * 11);
    const id = live.size ? pick([...live.keys()]) : "";
    let what = "";
    if (op <= 2 || !id) {
      await deliver(row(`m${++n}`));
      what = "新信";
    } else if (op === 3) {
      const old = live.get(id)!;
      await deliver({ ...row(id), ...(r() < 0.5 ? { vendor: old.vendor } : {}), ...(r() < 0.3 ? { ts: old.ts } : {}) });
      what = "重投覆盖";
    } else if (op === 4) {
      await deliver({ ...live.get(id)!, subj: `改${step}` });
      what = "重投只改主题";
    } else if (op === 5) {
      const ev = c.store.get(id)!;
      c.store.put({ ...ev, deleted: { mode: "delete", at: ts(), seq: ev.seq } } as Envelope);
      await c.svc.unindex(id);
      live.delete(id);
      what = "删信 (墓碑)";
    } else if (op === 6) {
      c.store.put({ ...mailEnv(row(`chat${step}`), OTHER), data: { title: "x", severity: "info" } } as Envelope);
      what = "普通聊天写入";
    } else if (op === 7) {
      const before = c.store.head() - Math.floor(r() * 20);
      c.store.clearGroup(MAIL_CHANNEL, before);
      await c.svc.reconcile();
      for (const k of [...live.keys()]) if (!c.store.get(k)) live.delete(k);
      what = "清空邮件群 (core.chat.cleared)";
    } else if (op === 8 && r() < 0.2) {
      c.store.clearGroup(MAIL_CHANNEL, c.store.head() + 1);
      await c.svc.wipe();
      live.clear();
      what = "删群 (core.chat.deleted)";
    } else if (op === 9) {
      c.store.pruneTombstones(Number.MAX_SAFE_INTEGER);
      what = "清墓碑";
    } else {
      // 漏了同步 (直接删 ev): 每天对账补上
      c.hub.exec("DELETE FROM ev WHERE id = ?", id);
      live.delete(id);
      await c.svc.reconcile();
      what = "对账";
    }
    await check(c, `第 ${step} 步 ${what}`);
    const rows = (c.f.db.prepare("SELECT ev FROM aioa_mail").all() as { ev: string }[]).map((x) => x.ev).sort();
    assert.deepEqual(rows, [...live.keys()].sort(), `第 ${step} 步 ${what}: 索引行与还在的信一致`);
  }
  assert.ok((await c.svc.facets()).vendors.length > 0);
});

test("计数错位时写信, 删信不报错", async () => {
  const c = setup();
  const m: Row = { ev: "a", ts: 10, account: "x", vendor: "V", frm: "f", subj: "s", cat: "AI" };
  await c.svc.index(c.store.put(mailEnv(m)));
  c.f.db.exec("UPDATE aioa_mail_facet SET n = 5");
  await c.svc.unindex("a");
  assert.equal((await c.svc.facets()).vendors[0]!.count, 5);
  c.f.db.exec("DELETE FROM aioa_mail_facet");
  await c.svc.index(c.store.put(mailEnv({ ...m, ev: "b", ts: 11 })));
  await c.svc.unindex("b");
});

test("没绑 D1: 索引与计数为空, 设置只在内存, 不报错", async () => {
  const hub = memSql();
  const store = new EventStore(hub, (fn) => fn());
  const svc = new MailService(undefined, hub);
  await svc.index(store.put(mailEnv({ ev: "a", ts: 10, account: "x", vendor: "V", frm: "f", subj: "s", cat: "AI" })));
  assert.deepEqual(await svc.list({ limit: 10 }), []);
  assert.deepEqual(await svc.facets(), { vendors: [], accounts: [], categories: [] });
  await svc.setConf("rules", [1]);
  assert.deepEqual(svc.getConf("rules", []), [1]);
  assert.equal(await svc.forwarded("k"), false);
  assert.equal(await svc.reconcile(), 0);
});

test("读写计量: 6750 封信, facets 只读计数行, 列表读 limit+1 行; 每封新信 D1 写 8 行, 原样重投 0 行", async () => {
  const c = setup();
  const N = 6750;
  for (let i = 0; i < N; i++) c.store.put(mailEnv({ ev: `m${i}`, ts: 1_000_000 + i * 7, account: `acc${i % 8}`, vendor: `vendor${(i * 31) % 60}`, frm: `f${i}@x`, subj: "S", cat: `cat${(i * 13) % 8}` }));
  // 批量灌: 直接按迁移的写法建索引行再重算计数 (逐封走 13 条语句太慢)
  await c.svc.init();
  const ins = c.f.db.prepare("INSERT INTO aioa_mail (ev, ts, account, vendor, frm, subj, cat) VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (let i = 0; i < N; i++) ins.run(`m${i}`, 1_000_000 + i * 7, `acc${i % 8}`, `vendor${(i * 31) % 60}`, `f${i}@x`, "s", `cat${(i * 13) % 8}`);
  const { rebuildFacetStmts } = await import("../src/mail/d1");
  for (const s of rebuildFacetStmts()) c.f.db.exec(s.sql);
  await check(c, "灌数据后");
  c.f.reset();
  const got = await c.svc.facets();
  const groups = got.vendors.length + got.accounts.length + got.categories.length;
  console.log(`facets: D1 读 ${c.f.read()} 行 (计数行 ${groups}), 语句 ${c.f.statements()}`);
  assert.equal(c.f.read(), groups);
  c.f.reset();
  const ids = await c.svc.list({ limit: 50, vendor: "vendor1" });
  console.log(`列表 (按厂商, 50 条一页): D1 读 ${c.f.read()} 行`);
  assert.equal(ids.length, 51);
  assert.equal(c.f.read(), 51);
  const m: Row = { ev: "new1", ts: 9_000_000, account: "acc1", vendor: "vendor1", frm: "z@x", subj: "S", cat: "cat1" };
  c.f.reset();
  await c.svc.index(c.store.put(mailEnv(m)));
  console.log(`新信: D1 写 ${c.f.written()} 行 (口径见 d1-fake.ts), ${c.f.statements()} 条语句一批`);
  assert.equal(c.f.written(), 8, "1 行 + 4 个索引 + 3 格计数");
  c.f.reset();
  await c.svc.index(c.store.get("new1")!);
  assert.equal(c.f.written(), 0, "同样的值再记一次一行不写");
  const ev = c.store.get("new1")!;
  c.store.put({ ...ev, deleted: { mode: "delete", at: 1, seq: ev.seq } } as Envelope);
  c.f.reset();
  await c.svc.unindex("new1");
  console.log(`删信: D1 写 ${c.f.written()} 行`);
  await check(c, "计量后");
});
