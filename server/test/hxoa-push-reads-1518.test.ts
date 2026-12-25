import assert from "node:assert/strict";
import { test } from "node:test";
import { CardStore, type CardRow } from "../src/hxoa/card-store";
import { MappingStore } from "../src/hxoa/mapping";
import { memSql } from "./sql";

// #1518: hxoa 每次推心跳逐个连接令牌问开着的进度卡与令牌关联; 同一次唤醒里重复问不再打库, 写入后立刻读到新值, 结果与直接查库一致

function counted(re: RegExp) {
  const raw = memSql();
  const box = { n: 0 };
  const sql = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*select/i.test(q) && re.test(q)) box.n++;
      return raw.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  return { raw, sql, box };
}

const card = (id: string, conn: string, tok: string, created: number, done = false, agent = "a"): CardRow => ({
  id, channel: "r1", issue: 1, grant: "g1", conn, tok, u: "u1", created, wrote: created, dirty: false, done,
  card: { issue: 1, agent, state: done ? "done" : "working", origin: "group" },
});

test("进度卡 openOf: 按 (conn, tok) 读一次 (没有也留); 开卡, 换内容, 只在内存的新内容, 收卡, 清账号后立刻读到新值; 换实例读库一致", () => {
  const { sql, raw, box } = counted(/hxoa_card\b/);
  const s = new CardStore(sql);
  s.put(card("k1", "c", "t1", 1));
  s.put(card("k2", "c", "t1", 2));
  s.put(card("k3", "c", "t2", 3, true));
  box.n = 0;
  for (let i = 0; i < 20; i++) {
    assert.deepEqual(s.openOf("c", "t1").map((c) => c.id), ["k2", "k1"], "新的在前");
    assert.deepEqual(s.openOf("c", "t2"), [], "收了的不算");
    assert.deepEqual(s.openOf("c", "t3"), []);
  }
  assert.equal(box.n, 1, "整条接入一条 (#1555 按接入读齐开卡), 之后心跳不再打库");
  s.put(card("k4", "c", "t3", 4));
  assert.deepEqual(s.openOf("c", "t3").map((c) => c.id), ["k4"], "开卡立刻读到");
  s.hold({ ...card("k2", "c", "t1", 2), card: { issue: 1, agent: "新内容", state: "working", origin: "group" } });
  assert.equal(s.openOf("c", "t1")[0]?.card.agent, "新内容", "只在内存的新内容照旧盖上");
  s.put(card("k1", "c", "t1", 1, false, "换了"));
  assert.equal(s.openOf("c", "t1")[1]?.card.agent, "换了", "换内容就地改");
  s.put(card("k2", "c", "t1", 2, true));
  assert.deepEqual(s.openOf("c", "t1").map((c) => c.id), ["k1"], "收卡移除");
  assert.equal(box.n, 1, "写入后不重读");
  const fresh = new CardStore(raw);
  for (const t of ["t1", "t2", "t3"]) assert.deepEqual(fresh.openOf("c", t).map((c) => [c.id, c.card.agent, c.done]), s.openOf("c", t).map((c) => [c.id, c.card.agent, c.done]), t);
  s.purge("u1");
  assert.deepEqual(s.openOf("c", "t1"), [], "清账号后读不到");
});

test("令牌关联 linkOf: 按接入一次读齐 (没有的也是 null); 加, 删, 撤单把, 清账号后立刻读到新值; 结果与单查一致", () => {
  const { sql, raw, box } = counted(/hxoa_links\b/);
  const m = new MappingStore(sql);
  m.link({ grant: "g2", conn: "c", tok: "t1", ws: "w", base: "b", sealed: "" }, "u1");
  m.link({ grant: "g1", conn: "c", tok: "t1", ws: "w", base: "b", sealed: "" }, "u1");
  m.link({ grant: "g3", conn: "c", tok: "t2", ws: "w", base: "b", sealed: "" }, "u2");
  m.link({ grant: "g4", conn: "d", tok: "t1", ws: "w", base: "b", sealed: "" }, "u1");
  const single = (conn: string, tok: string) => raw.exec<{ grant: string }>("SELECT grant FROM p_hengxin666_hxoa_links WHERE conn = ? AND tok = ?", conn, tok).toArray()[0]?.grant ?? null;
  box.n = 0;
  for (let i = 0; i < 20; i++) {
    for (const [c, t] of [["c", "t1"], ["c", "t2"], ["c", "t9"], ["d", "t1"]] as const) assert.equal(m.linkOf(c, t)?.grant ?? null, single(c, t), `${c} ${t}`);
  }
  assert.equal(box.n, 2, "每条接入一条");
  assert.equal(m.linkOf("c", "t1")?.grant, "g1", "同令牌多授权时取 grant 最小的, 与单查同序");
  m.linkOf("c", "t1")!.grant = "改了";
  assert.equal(m.linkOf("c", "t1")?.grant, "g1", "返回副本");
  m.link({ grant: "g5", conn: "c", tok: "t9", ws: "w", base: "b", sealed: "" }, "u1");
  assert.equal(m.linkOf("c", "t9")?.grant, "g5", "新关联立刻读到");
  m.dropLink("g3", "c", "t2");
  assert.equal(m.linkOf("c", "t2"), null, "撤单把");
  m.unlink("g4");
  assert.equal(m.linkOf("d", "t1"), null, "删授权");
  m.purge("u1");
  assert.equal(m.linkOf("c", "t1"), null, "清账号");
  assert.equal(m.linkOf("c", "t9"), null);
});
