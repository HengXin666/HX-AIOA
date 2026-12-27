import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { BridgeOpen } from "../src/ctx/bridge-open";
import { ctxSchema } from "../src/ctx/store-schema";
import { memSql } from "./sql";

// #1910: 回调每次读的行。改前 (main a598b4f) 同一实例按同一去重键查几次就读几次库 (查无也读); 冷实例回调按网关消息 id 找转发行先整表装开着与刚落定的行
const BEFORE = { dedupePer: 1 };

function counted() {
  const raw = memSql();
  const stmts: string[] = [];
  const sql = new Proxy(raw, {
    get(t, p) {
      if (p === "exec") return (q: string, ...b: SqlStorageValue[]) => (stmts.push(q), t.exec(q, ...b));
      return Reflect.get(t, p, t) as unknown;
    },
  });
  return { sql, stmts, n: (re: RegExp) => stmts.filter((q) => re.test(q)).length };
}

const DEDUPE = /FROM ev WHERE dedupe = \?/;
let at = 1;
const card = (key: string, text: string, state = "going"): Envelope => ({ id: `e_${key}`, seq: 0, ts: at++, kind: "event", source: { id: "ctx:g1", name: "Hark", type: "agent" }, channel: "1001", priority: "happening", dedupeKey: key, data: { title: text, card: { state, parts: [{ type: "markdown", text }] } } }) as unknown as Envelope;

test("同一去重键同一实例只读一次库, 查无也记住", () => {
  const c = counted();
  const s = new EventStore(c.sql, (fn) => fn());
  for (let i = 0; i < 4; i++) assert.equal(s.byDedupe("ctx:g1|bridge:7"), null);
  assert.equal(c.n(DEDUPE), 1, `4 次查无改前 ${4 * BEFORE.dedupePer} 句`);
  const put = s.put(card("bridge:7", "首段"));
  for (let i = 0; i < 3; i++) assert.equal(s.byDedupe("ctx:g1|bridge:7")?.seq, put.seq);
  assert.equal(c.n(DEDUPE), 1, "插进来的这行直接记住, 不再读库");
});

test("改写, 原地落定, 删除, 清群后立刻读到库里的新值", () => {
  const c = counted();
  const s = new EventStore(c.sql, (fn) => fn());
  const k = "ctx:g1|bridge:9";
  const a = s.put(card("bridge:9", "一"));
  assert.equal(s.byDedupe(k)?.seq, a.seq);
  assert.ok(s.rewrite({ ...a, data: { ...a.data, title: "改" } } as Envelope));
  assert.equal(s.byDedupe(k)?.data.title, "改", "只改正文: 记住的行作废");
  const done = s.settleInPlace({ ...card("bridge:9", "定稿", "done"), id: a.id } as Envelope);
  assert.ok(done);
  assert.equal(s.byDedupe(k)?.data.title, "定稿");
  assert.equal(s.byDedupe(k)?.seq, a.seq, "原地落定 seq 不变");
  const b = s.put(card("bridge:9", "换新"));
  assert.ok(b.seq > a.seq);
  assert.equal(s.byDedupe(k)?.seq, b.seq, "换新 seq 读到新那行");
  s.clearGroup("1001", b.seq + 1);
  assert.equal(s.byDedupe(k), null, "清群后查无");
  const raw = new EventStore(c.sql, (fn) => fn());
  assert.equal(raw.byDedupe(k), null, "和新实例读库一致");
});

test("别的键插行后本键仍读对", () => {
  const c = counted();
  const s = new EventStore(c.sql, (fn) => fn());
  assert.equal(s.byDedupe("ctx:g1|x"), null);
  s.put(card("x", "后来"));
  assert.equal(s.byDedupe("ctx:g1|x")?.data.title, "后来");
  s.put({ ...card("y", "另一张") });
  assert.equal(s.byDedupe("ctx:g1|x")?.data.title, "后来", "别的键插行后重读仍对");
});

const NOW = 1_800_000_000_000;
test("冷实例按网关消息 id 找转发行不整表装", () => {
  const c = counted();
  ctxSchema(c.sql);
  for (let i = 0; i < 200; i++) c.sql.exec("INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)", `g${i % 40}`, i + 1, `100${i % 9}`, "gw", `m${i}`, i % 3 ? "replied" : "forwarded", NOW - i * 1000, i % 3 ? NOW - i * 500 : 0);
  const bo = new BridgeOpen(c.sql);
  const before = c.stmts.length;
  assert.equal(bo.byMid("gw", "m3"), undefined, "没装着: 交给调用方按 (gateway, mid) 读一行");
  assert.equal(c.stmts.length - before, 0, "改前这里整表装开着的与刚落定的两句");
  const mine = bo.opensOf("g3", NOW);
  assert.ok(mine.length > 0);
  assert.equal(bo.byMid("gw", mine[0]!.mid)?.seq, mine[0]!.seq, "按令牌装过的行里找得到");
  bo.opens(NOW);
  assert.equal(bo.byMid("gw", "m1"), undefined, "只装开着的 (#1943): 刚落定的按需才装, 调用方按 (gateway, mid) 读一行");
  bo.settledSince(NOW - 60_000, NOW);
  assert.equal(bo.byMid("gw", "m1")?.seq, 2, "落定的装着时同改前: 刚落定的也在内存");
});
