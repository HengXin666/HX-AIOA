import assert from "node:assert/strict";
import { test } from "node:test";
import { CardStore, type CardRow } from "../src/hxoa/card-store";
import { MappingStore } from "../src/hxoa/mapping";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1555: hxoa 推心跳冷唤醒: 开卡按接入一次读齐 (只读开卡), 关联整份存一行; 结果与逐个查, 整读关联一致

const card = (id: string, conn: string, tok: string, created: number, done = false): CardRow => ({
  id, channel: "r1", issue: 1, grant: "g1", conn, tok, u: "u1", created, wrote: created, dirty: false, done,
  card: { issue: 1, agent: "a", state: done ? "done" : "working", origin: "group" },
});
const TOKS = Array.from({ length: 14 }, (_, i) => `t${i}`);

test("开卡: 冷唤醒一条接入 14 个令牌只读一次且只读开卡; 开卡, 收卡, 别的接入, 换实例都与逐个查一致", () => {
  const raw = memSql();
  const w = new CardStore(raw);
  for (let i = 0; i < 200; i++) w.put(card(`old${i}`, "c", TOKS[i % 14]!, i, true));
  w.put(card("k1", "c", "t1", 1000));
  w.put(card("k2", "c", "t1", 1001));
  w.put(card("k5", "c", "t5", 1002));
  w.put(card("d1", "d", "t1", 1003));
  const single = (conn: string, tok: string) => raw.exec<{ id: string }>("SELECT id FROM p_hengxin666_hxoa_card WHERE conn = ? AND tok = ? AND done = 0 ORDER BY created DESC, id DESC", conn, tok).toArray().map((r) => r.id);
  const m = meteredSql(raw);
  const s = new CardStore(m.sql);
  m.reset();
  for (let i = 0; i < 3; i++) for (const t of TOKS) assert.deepEqual(s.openOf("c", t).map((c) => c.id), single("c", t), t);
  assert.equal(m.statements(/hxoa_card\b/).length, 1, "冷唤醒整条接入一条语句");
  assert.equal(m.rowsRead(/hxoa_card\b/), 3, "只读开着的 3 张, 不读收了的 200 张");
  assert.deepEqual(s.openOf("d", "t1").map((c) => c.id), ["d1"], "别的接入各读各的");
  s.put(card("k9", "c", "t9", 1004));
  assert.deepEqual(s.openOf("c", "t9").map((c) => c.id), ["k9"], "读过的接入里原来没有开卡的令牌, 开卡立刻读到");
  s.put(card("k5", "c", "t5", 1002, true));
  assert.deepEqual(s.openOf("c", "t5"), [], "收卡移除");
  const fresh = new CardStore(raw);
  for (const t of TOKS) assert.deepEqual(fresh.openOf("c", t).map((c) => c.id), s.openOf("c", t).map((c) => c.id), `换实例 ${t}`);
});

test("关联: 冷唤醒读 1 行不整读关联; 加, 撤单把, 删授权, 清账号后换实例与整读一致", () => {
  const raw = memSql();
  const w = new MappingStore(raw);
  for (const t of TOKS) for (const g of ["g3", "g1", "g2"]) w.link({ grant: `${g}-${t}`, conn: "c", tok: t, ws: "w", base: "b", sealed: "" }, g === "g2" ? "u2" : "u1");
  const whole = (conn: string, tok: string) => raw.exec<{ grant: string }>("SELECT grant FROM p_hengxin666_hxoa_links WHERE conn = ? AND tok = ? ORDER BY grant LIMIT 1", conn, tok).toArray()[0]?.grant ?? null;
  const cold = () => {
    const m = meteredSql(raw);
    return { m, s: new MappingStore(m.sql) };
  };
  const check = (why: string) => {
    const { s } = cold();
    for (const t of [...TOKS, "t99"]) assert.equal(s.linkOf("c", t)?.grant ?? null, whole("c", t), `${why} ${t}`);
  };
  check("第一次 (重算写回)");
  const { m, s } = cold();
  m.reset();
  for (let i = 0; i < 3; i++) for (const t of TOKS) assert.equal(s.linkOf("c", t)?.grant, `g1-${t}`);
  assert.equal(m.rowsRead(/hxoa_links\b/), 0, "冷唤醒不读关联表");
  assert.equal(m.rowsRead(/hxoa_conn_tok\b/), 1, "读整份结果 1 行");
  w.link({ grant: "g0-t3", conn: "c", tok: "t3", ws: "w", base: "b", sealed: "" }, "u1");
  check("加关联");
  w.dropLink("g0-t3", "c", "t3");
  w.dropLink("g1-t4", "c", "t4");
  check("撤单把");
  w.unlink("g1-t5");
  check("删授权");
  w.purge("u1");
  check("清账号");
});
