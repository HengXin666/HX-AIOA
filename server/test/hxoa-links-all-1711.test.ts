import assert from "node:assert/strict";
import { test } from "node:test";
import { MappingStore } from "../src/hxoa/mapping";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1711: 群里的 Agent 列表每把外接令牌问 hxoa 关联 (linksByGrant); 原来冷唤醒每把令牌一条语句, 改成整份关联存一行, 冷唤醒读 1 行; 结果与逐个查一致

const GRANTS = Array.from({ length: 40 }, (_, i) => `g${String(i).padStart(2, "0")}`);
const single = (raw: SqlStorage, grant: string) =>
  raw.exec<Record<string, string>>("SELECT grant, conn, tok, ws, base, sealed, u AS owner FROM p_hengxin666_hxoa_links WHERE grant = ?", grant).toArray().map((r) => ({ ...r }));

test("冷唤醒 40 把令牌各问 3 遍只读 link_all 1 行, 不读关联表; 加, 撤单把, 删授权, 清账号后换实例与逐个查一致", () => {
  const raw = memSql();
  const w = new MappingStore(raw);
  for (const g of GRANTS) for (const c of ["c1", "c2"]) w.link({ grant: g, conn: c, tok: `t-${g}`, ws: "w", base: "b", sealed: "s" }, g < "g20" ? "u1" : "u2");
  const cold = () => {
    const m = meteredSql(raw);
    return { m, s: new MappingStore(m.sql) };
  };
  const check = (why: string) => {
    const { s } = cold();
    for (const g of [...GRANTS, "none"]) {
      assert.deepEqual(s.linksByGrant(g), single(raw, g), `${why} ${g}`);
      assert.deepEqual(s.linkByGrant(g), single(raw, g)[0] ?? null, `${why} 第一把 ${g}`);
    }
  };
  check("第一次 (重算写回)");
  const { m, s } = cold();
  m.reset();
  for (let i = 0; i < 3; i++) for (const g of GRANTS) assert.equal(s.linksByGrant(g).length, 2);
  assert.equal(m.rowsRead(/hxoa_links\b/), 0, "冷唤醒不读关联表");
  assert.equal(m.rowsRead(/hxoa_link_all\b/), 1, "读整份 1 行");
  assert.equal(m.rowsWritten(/./), 0, "只读不写");
  const got = s.linksByGrant("g01");
  got[0]!.ws = "改了";
  assert.equal(s.linksByGrant("g01")[0]!.ws, "w", "返回副本");

  s.link({ grant: "g01", conn: "c3", tok: "t-new", ws: "w2", base: "b", sealed: "" }, "u1");
  assert.equal(s.linksByGrant("g01").length, 3, "同实例加关联立刻读到");
  check("加关联");
  w.dropLink("g02", "c1", "t-g02");
  check("撤单把");
  w.unlink("g03");
  check("删授权");
  w.link({ grant: "g99", conn: "c1", tok: "t-g99", ws: "w", base: "b", sealed: "" }, "u3");
  check("新授权");
  w.purge("u2");
  check("清账号");
});

test("link_all 那行坏了: 照常整读关联表重算, 结果不变", () => {
  const raw = memSql();
  const w = new MappingStore(raw);
  w.link({ grant: "g1", conn: "c", tok: "t", ws: "w", base: "b", sealed: "" }, "u1");
  w.linksByGrant("g1");
  raw.exec("UPDATE p_hengxin666_hxoa_link_all SET body = '{坏' WHERE k = 0");
  assert.deepEqual(new MappingStore(raw).linksByGrant("g1"), single(raw, "g1"));
});
