import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIL_CHANNEL, type Envelope, type MailFacet, type MailFacets } from "@hx-aioa/protocol";
import { MailStore, type MailRow } from "../src/mail/store";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

const OTHER = "g";
const SUBJ = "s";
const NEW_ID = "new1";
const CAT = "AI";
const VENDOR = "V";
const COLS = ["vendor", "account", "cat"] as const;
type Col = (typeof COLS)[number];
type Ctx = { sql: SqlStorage; store: EventStore; mail: MailStore };

function setup(sql = memSql()): Ctx {
  const store = new EventStore(sql, (fn) => fn());
  return { sql, store, mail: new MailStore(sql) };
}

// 旧实现原样: 三次 GROUP BY 联表, 作为对照
const OLD_FACET = (col: Col) => `SELECT m.${col} AS k, COUNT(*) AS n, MAX(m.ts) AS m, m.frm AS f FROM mail m JOIN ev e ON e.id = m.ev AND e.gone IS NULL GROUP BY m.${col} ORDER BY m DESC`;

function reference(sql: SqlStorage): MailFacets {
  const one = (col: Col) => sql.exec<{ k: string; n: number; m: number; f: string }>(OLD_FACET(col)).toArray().map((r) => ({ key: r.k, count: r.n, last: r.m, from: r.f }));
  return { vendors: one("vendor"), accounts: one("account"), categories: one("cat") };
}

const byKey = (l: MailFacet[]) => [...l].sort((a, b) => a.key.localeCompare(b.key));
const norm = (f: MailFacets) => ({ vendors: byKey(f.vendors), accounts: byKey(f.accounts), categories: byKey(f.categories) });
const sortedByLast = (l: MailFacet[]) => l.every((x, i) => i === 0 || l[i - 1]!.last >= x.last);

function check(c: Ctx, step: string): void {
  const got = c.mail.facets();
  assert.deepEqual(norm(got), norm(reference(c.sql)), step);
  assert.ok(sortedByLast(got.vendors) && sortedByLast(got.accounts) && sortedByLast(got.categories), `${step}: 按最近时间倒序`);
}

function envOf(id: string, ts: number, channel = MAIL_CHANNEL, gone?: number): Envelope {
  const e = { id, seq: 0, ts, kind: "event", source: { id: "mail:x", name: "x", type: "email" }, channel, priority: "worth_reading", data: { title: id, severity: "info" } } as Envelope;
  if (gone) e.deleted = { mode: "delete", at: gone, seq: 0 };
  return e;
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

test("增量计数: 随机增删改清墓碑后与旧 GROUP BY 逐步一致", () => {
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
  const accounts = ["a@x", "b@x", "未知"];
  const cats = ["开发", "AI", "其他"];
  const row = (ev: string): MailRow => ({ ev, ts: ts(), account: pick(accounts), vendor: pick(vendors), frm: `f${Math.floor(r() * 1e6)}@x`, subj: "Hi", cat: pick(cats) });
  const rows = new Map<string, MailRow>();
  let n = 0;
  const known = () => [...rows.keys()];
  for (let step = 0; step < 600; step++) {
    const op = step < 40 ? 0 : Math.floor(r() * 12);
    const id = known().length ? pick(known()) : "";
    let what = "";
    if (op <= 2 || !id) {
      const m = row(`m${++n}`);
      c.store.put(envOf(m.ev, m.ts));
      c.mail.add(m);
      rows.set(m.ev, m);
      what = "新信";
    } else if (op === 3) {
      const m = { ...row(id), ...(r() < 0.5 ? { vendor: rows.get(id)!.vendor } : {}) };
      if (r() < 0.5) c.store.put(envOf(id, m.ts));
      c.mail.add(m);
      rows.set(id, m);
      what = "重投覆盖";
    } else if (op === 4) {
      c.store.put(envOf(id, rows.get(id)!.ts, MAIL_CHANNEL, ts()));
      what = "撤回 (墓碑)";
    } else if (op === 5) {
      c.store.put(envOf(id, rows.get(id)!.ts));
      what = "卡式删旧插新 / 复活";
    } else if (op === 6) {
      c.sql.exec("UPDATE ev SET gone = ? WHERE id = ?", r() < 0.5 ? ts() : null, id);
      what = "直接改 gone";
    } else if (op === 7) {
      c.sql.exec("UPDATE mail SET cat = ? WHERE ev = ?", pick(cats), id);
      what = "改分类";
    } else if (op === 8) {
      c.store.put(envOf(`chat${step}`, ts(), OTHER));
      what = "普通聊天写入";
    } else if (op === 9) {
      if (r() < 0.3) {
        c.store.clearGroup(MAIL_CHANNEL, c.store.head() - Math.floor(r() * 20));
        what = "清空邮件群";
      } else {
        c.sql.exec("DELETE FROM mail WHERE ev = ?", id);
        rows.delete(id);
        what = "删索引行";
      }
    } else if (op === 10) {
      for (const e of [...rows.keys()]) if (!c.sql.exec("SELECT 1 FROM ev WHERE id = ?", e).toArray().length || c.sql.exec("SELECT 1 FROM ev WHERE id = ? AND gone IS NOT NULL", e).toArray().length) rows.delete(e);
      c.mail.prune();
      c.store.pruneTombstones(Number.MAX_SAFE_INTEGER);
      what = "prune + 清墓碑";
    } else {
      // 先有索引行后有消息 (顺序反过来也要对)
      const m = row(`m${++n}`);
      c.mail.add(m);
      c.store.put(envOf(m.ev, m.ts));
      rows.set(m.ev, m);
      what = "先索引后消息";
    }
    check(c, `第 ${step} 步 ${what}`);
  }
  assert.ok(c.mail.facets().vendors.length > 0);
});

test("升级: 旧库没有计数表, 构造时按旧 GROUP BY 回填; 版本标记在就不再重建", () => {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  sql.exec("CREATE TABLE mail (ev TEXT PRIMARY KEY, ts INTEGER NOT NULL, account TEXT NOT NULL, vendor TEXT NOT NULL, frm TEXT NOT NULL, subj TEXT, cat TEXT)");
  sql.exec("CREATE TABLE mail_conf (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  sql.exec("INSERT INTO mail_conf (k, v) VALUES ('relay_fixed', 'true')");
  for (let i = 0; i < 50; i++) {
    store.put(envOf(`o${i}`, 1000 + i, MAIL_CHANNEL, i % 7 === 0 ? 99 : undefined));
    sql.exec("INSERT INTO mail VALUES (?, ?, ?, ?, ?, ?, ?)", `o${i}`, 1000 + i, `acc${i % 3}`, `v${i % 5}`, `f${i}`, SUBJ, `c${i % 4}`);
  }
  const c = { sql, store, mail: new MailStore(sql) };
  check(c, "回填");
  sql.exec("UPDATE mail_facet SET n = 999");
  const again = new MailStore(sql);
  assert.ok(again.facets().vendors.every((f) => f.count === 999), "标记对时不重建");
});

test("消息改到别的群: 计数只算邮件群 (邮件行只挂邮件群, 正常数据与旧口径一致)", () => {
  const c = setup();
  c.store.put(envOf("a", 10));
  c.mail.add({ ev: "a", ts: 10, account: "x", vendor: VENDOR, frm: "f", subj: SUBJ, cat: CAT });
  c.sql.exec("UPDATE ev SET grp = ? WHERE id = 'a'", OTHER);
  assert.deepEqual(c.mail.facets().vendors, []);
  c.sql.exec("UPDATE ev SET grp = ? WHERE id = 'a'", MAIL_CHANNEL);
  check(c, "改回邮件群");
});

test("计数错位时写信不报错", () => {
  const c = setup();
  c.store.put(envOf("a", 10));
  c.mail.add({ ev: "a", ts: 10, account: "x", vendor: VENDOR, frm: "f", subj: SUBJ, cat: CAT });
  c.sql.exec("UPDATE mail_facet SET n = 5");
  c.sql.exec("DELETE FROM ev WHERE id = 'a'");
  assert.equal(c.mail.facets().vendors[0]!.count, 5);
});

// 读行计量: 近似 CF rowsRead 口径 (SCAN 记整表行数, SEARCH 在 SCAN 之后按外层行数逐行探一次, 否则记 max(1, 返回行数))
type Meter = { reads: number; tables: Record<string, number> };
const ALIAS = /\b(?:from|join)\s+(\w+)(?:\s+(?:as\s+)?(?!on\b|where\b|join\b|group\b|order\b|left\b|inner\b|indexed\b)(\w+))?/gi;

function planReads(raw: SqlStorage["exec"], q: string, binds: unknown[], returned: number): { reads: number; tables: Record<string, number> } {
  const alias = new Map<string, string>();
  for (const m of q.matchAll(ALIAS)) {
    alias.set(m[1]!, m[1]!);
    if (m[2]) alias.set(m[2], m[1]!);
  }
  const count = (t: string) => Number(raw(`SELECT COUNT(*) AS n FROM ${t}`).toArray()[0]!.n);
  const tables: Record<string, number> = {};
  let reads = 0;
  let outer = 0;
  for (const p of raw(`EXPLAIN QUERY PLAN ${q}`, ...binds).toArray() as { detail: string }[]) {
    const m = /^(SCAN|SEARCH) (\w+)/.exec(p.detail);
    const t = m && alias.get(m[2]!);
    if (!m || !t) continue;
    const n = m[1] === "SCAN" ? count(t) : outer || Math.max(1, returned);
    if (m[1] === "SCAN") outer = count(t);
    tables[t] = (tables[t] ?? 0) + n;
    reads += n;
  }
  return { reads, tables };
}

function meterReads(sql: SqlStorage): { m: Meter; raw: SqlStorage["exec"] } {
  const raw = sql.exec.bind(sql);
  const m: Meter = { reads: 0, tables: {} };
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const r = raw(q, ...b);
      if (/^\s*(select|with)\b/i.test(q)) {
        const p = planReads(raw, q, b, r.toArray().length);
        m.reads += p.reads;
        for (const [t, n] of Object.entries(p.tables)) m.tables[t] = (m.tables[t] ?? 0) + n;
      }
      return r;
    },
  });
  return { m, raw };
}

// 触发器读行: 取出触发器 SQL, 把 OLD/NEW 换成实际值, WHEN 与每条动作各按上面的口径估一次
function triggerReads(raw: SqlStorage["exec"], table: string, event: "INSERT" | "DELETE", row: Record<string, unknown>): { fired: string[]; reads: number } {
  const lit = (v: unknown) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
  const sub = (s: string) => s.replace(/\b(?:OLD|NEW)\.(\w+)/g, (_, c: string) => lit(row[c]));
  const trig = raw("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?", table).toArray() as { name: string; sql: string }[];
  const fired: string[] = [];
  let reads = 0;
  for (const t of trig) {
    const m = /AFTER (\w+)[\s\S]*?WHEN ([\s\S]*?) BEGIN\n([\s\S]*)\nEND$/.exec(t.sql);
    if (!m || m[1] !== event) continue;
    const when = `SELECT (${sub(m[2]!)}) AS ok`;
    const ok = Number(raw(when).toArray()[0]!.ok);
    reads += planReads(raw, when, [], 1).reads;
    if (!ok) continue;
    fired.push(t.name);
    for (const st of m[3]!.split(";\n").map((s) => s.replace(/;$/, ""))) {
      reads += planReads(raw, sub(st), [], 1).reads + (/ON CONFLICT/.test(st) ? 1 : 0);
    }
  }
  return { fired, reads };
}

const changes = (raw: SqlStorage["exec"]) => Number(raw("SELECT total_changes() AS n").toArray()[0]!.n);

test("读行计量: 6750 封信, 旧 facets 万级, 新 facets 百级; 写入路径的额外读写", () => {
  const c = setup();
  const N = 6750;
  for (let i = 0; i < N; i++) {
    c.store.put(envOf(`m${i}`, 1_000_000 + i * 7));
    c.mail.add({ ev: `m${i}`, ts: 1_000_000 + i * 7, account: `acc${i % 8}`, vendor: `vendor${(i * 31) % 60}`, frm: `f${i}@x`, subj: SUBJ, cat: `cat${(i * 13) % 8}` });
  }
  for (let i = 0; i < 300; i++) c.store.put(envOf(`chat${i}`, 2_000_000 + i, OTHER));
  check(c, "灌数据后");
  const { m, raw } = meterReads(c.sql);
  const per = COLS.map((col) => {
    const before = m.reads;
    c.sql.exec(OLD_FACET(col));
    return m.reads - before;
  });
  const oldTotal = per.reduce((a, n) => a + n, 0);
  m.reads = 0;
  const got = c.mail.facets();
  const newReads = m.reads;
  const groups = got.vendors.length + got.accounts.length + got.categories.length;
  console.log(`旧 facets 读行: 每次 ${per.join(" / ")} (vendor / account / cat), 合计 ${oldTotal}`);
  console.log(`新 facets 读行: ${newReads} (计数行 ${groups})`);
  assert.ok(per.every((n) => n >= 10_000) && oldTotal >= 30_000);
  assert.ok(newReads < 1000);
  assert.equal(newReads, groups);

  const w0 = changes(raw);
  const ev = envOf(NEW_ID, 9_000_000);
  c.store.put(ev);
  const evRow = raw("SELECT * FROM ev WHERE id = ?", NEW_ID).toArray()[0]!;
  const t1 = triggerReads(raw, "ev", "INSERT", evRow);
  const w1 = changes(raw);
  const row: MailRow = { ev: NEW_ID, ts: 9_000_000, account: "acc1", vendor: "vendor1", frm: "z@x", subj: SUBJ, cat: "cat1" };
  c.mail.add(row);
  const t2 = triggerReads(raw, "mail", "INSERT", raw("SELECT * FROM mail WHERE ev = ?", NEW_ID).toArray()[0]!);
  const w2 = changes(raw);
  console.log(`新信写入: 消息入库触发 ${t1.fired.join(",") || "无"} 额外读 ${t1.reads} 写 ${w1 - w0 - 1}; 索引入库触发 ${t2.fired.join(",")} 额外读 ${t2.reads} 写 ${w2 - w1 - 1}`);
  assert.equal(w2 - w1 - 1, 3, "每封新信多写 3 行计数");

  const w3 = changes(raw);
  c.store.put(envOf("chatX", 9_000_001, OTHER));
  const t3 = triggerReads(raw, "ev", "INSERT", raw("SELECT * FROM ev WHERE id = 'chatX'").toArray()[0]!);
  const w4 = changes(raw);
  console.log(`普通聊天写入: 触发 ${t3.fired.join(",") || "无"} 额外读 ${t3.reads} 额外写 ${w4 - w3 - 1}`);
  assert.deepEqual(t3.fired, []);
  assert.equal(t3.reads, 0);
  assert.equal(w4 - w3 - 1, 0);
  check(c, "计量后");
});
