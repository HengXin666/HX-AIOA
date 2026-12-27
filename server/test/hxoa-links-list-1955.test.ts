import assert from "node:assert/strict";
import { test } from "node:test";
import { MappingStore } from "../src/hxoa/mapping";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1955: 按接入 / 封存 / 全部列关联从整份关联 (link_all 一行) 里挑, 冷唤醒不再按条件读关联表; 结果与顺序同原来那几条 SQL
test("#1955 links(conn), sealedLinks, allLinks: 冷唤醒只读 link_all 1 行, 结果同原 SQL, 改后换实例照旧一致", () => {
  const raw = memSql();
  const w = new MappingStore(raw);
  for (let g = 0; g < 30; g++) for (const c of ["c1", "c2", "c3"]) w.link({ grant: `g${String(29 - g).padStart(2, "0")}`, conn: c, tok: `t${g % 7}`, ws: "w", base: "b", sealed: g % 4 ? "" : "s" }, g % 3 ? "u1" : "u2");
  w.linksByGrant("g00"); // 写回 link_all
  const T = "p_hengxin666_hxoa_links";
  const old = {
    links: (c: string) => raw.exec(`SELECT grant, conn, tok FROM ${T} WHERE conn = ?`, c).toArray().map((r) => ({ ...r })),
    sealed: () => raw.exec(`SELECT grant, conn, tok, ws, base, sealed, u AS owner FROM ${T} WHERE sealed <> ''`).toArray().map((r) => ({ ...r })),
    all: () => raw.exec(`SELECT DISTINCT conn, tok, u FROM ${T}`).toArray().map((r) => JSON.stringify(r)).sort(),
  };
  const check = (why: string) => {
    const m = meteredSql(raw);
    const s = new MappingStore(m.sql);
    m.reset();
    for (const c of ["c1", "c2", "c3", "none"]) assert.deepEqual(s.links(c), old.links(c), `${why} links ${c}`);
    assert.deepEqual(s.sealedLinks(), old.sealed(), `${why} sealed`);
    assert.deepEqual(s.allLinks().map((r) => JSON.stringify(r)).sort(), old.all(), `${why} all`);
    assert.equal(m.rowsRead(/hxoa_links\b/), 0, `${why} 不读关联表`);
    assert.ok(m.rowsRead(/hxoa_link_all\b/) <= 1, `${why} 只读 link_all 1 行`);
  };
  check("初始");
  w.dropLink("g05", "c2", "t2");
  check("撤单把");
  w.unlink("g07");
  check("删授权");
  w.link({ grant: "g99", conn: "c1", tok: "t0", ws: "w", base: "b", sealed: "s" }, "u3");
  check("新授权");
  w.purge("u2");
  check("清账号");
});
