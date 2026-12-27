import assert from "node:assert/strict";
import { test } from "node:test";
import { MappingStore } from "../src/hxoa/mapping";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #2217: 调度接入一把授权按映射的每个绑定颁一个连接令牌 (线上约 3 个), 原来逐个 link, 每把各重写一遍 link_all 与 conn_tok;
// 2026-12-27 当天 194 把授权写 link_all 559 行, conn_tok 616 行。成批记只在末了按授权 / 接入各写回一次, 结果与逐个记相同
const LINK_ALL = /p_hengxin666_hxoa_link_all\b/;
const CONN_TOK = /p_hengxin666_hxoa_conn_tok\b/;
const rows = (s: MappingStore, g: string) => s.linksByGrant(g);

/** 已有几把关联, link_all 与各接入的 conn_tok 都算过 (线上常态: 冷唤醒后读过一次)。 */
function seeded() {
  const raw = memSql();
  const w = new MappingStore(raw);
  w.link({ grant: "g0", conn: "c1", tok: "t0", ws: "w0", base: "b", sealed: "" }, "u1");
  w.link({ grant: "g0", conn: "c2", tok: "t9", ws: "w9", base: "b", sealed: "" }, "u1");
  w.linksByGrant("g0");
  for (const c of ["c1", "c2"]) w.linkOf(c, "t0");
  return raw;
}

const three = [
  { grant: "g1", conn: "c1", tok: "t1", ws: "HX-AIOA", base: "https://v", sealed: "s1" },
  { grant: "g1", conn: "c1", tok: "t2", ws: "HX-Home", base: "https://v", sealed: "s2" },
  { grant: "g1", conn: "c2", tok: "t3", ws: "HX-AIOA", base: "https://a", sealed: "s3" },
];

test("#2217 一把授权三个绑定成批记: link_all 写一次, conn_tok 每条接入写一次", () => {
  const m = meteredSql(seeded());
  const s = new MappingStore(m.sql);
  s.linksByGrant("g0");
  for (const c of ["c1", "c2"]) s.linkOf(c, "t0");
  m.reset();
  s.linkMany(three, "u1");
  assert.equal(m.rowsWritten(LINK_ALL), 1, "link_all 只写回一次");
  assert.equal(m.rowsWritten(CONN_TOK), 2, "两条接入各写一次 conn_tok");

  const one = meteredSql(seeded());
  const o = new MappingStore(one.sql);
  o.linksByGrant("g0");
  for (const c of ["c1", "c2"]) o.linkOf(c, "t0");
  one.reset();
  for (const l of three) o.link(l, "u1");
  assert.equal(one.rowsWritten(LINK_ALL), 3, "逐个记每把写一遍 (改前)");
  assert.equal(one.rowsWritten(CONN_TOK), 3);
});

test("#2217 成批记与逐个记读出来一样 (整份, 按接入, 按令牌), 换实例从库里读也一样", () => {
  const a = seeded(), b = seeded();
  new MappingStore(a).linkMany(three, "u1");
  const sb = new MappingStore(b);
  for (const l of three) sb.link(l, "u1");
  for (const raw of [a, b]) {
    const fresh = new MappingStore(raw);
    assert.deepEqual(rows(fresh, "g1"), rows(new MappingStore(b), "g1"));
    assert.deepEqual(fresh.links("c1"), new MappingStore(b).links("c1"));
    for (const [c, t] of [["c1", "t1"], ["c1", "t2"], ["c2", "t3"], ["c1", "t0"]] as const) assert.deepEqual(fresh.linkOf(c, t), new MappingStore(b).linkOf(c, t));
  }
  assert.equal(rows(new MappingStore(a), "g1").length, 3);
  assert.equal(new MappingStore(a).linkOf("c2", "t3")?.grant, "g1");
});

test("#2217 空的一批什么都不写, 作废通知按授权只发一次", () => {
  const m = meteredSql(seeded());
  const s = new MappingStore(m.sql);
  const seen: (string | undefined)[] = [];
  s.onWrite = (g) => void seen.push(g);
  m.reset();
  s.linkMany([], "u1");
  assert.equal(m.rowsWritten(), 0);
  s.linkMany(three, "u1");
  assert.deepEqual(seen, ["g1"]);
});
