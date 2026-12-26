import assert from "node:assert/strict";
import { test } from "node:test";
import { MappingStore } from "../src/hxoa/mapping";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1873: 06:00 额度检查 POST ctx/grants/:id/release 35 次读了 hxoa_links 6,597 行 (每次整表 188 行)。
// 吊销切点先 linksByGrant 再 unlink; 原来 unlink / link / dropLink 删掉 link_all 与 conn_tok, 下一次吊销与下一次心跳整读重算。
// 改成写时只按主键 / (conn, tok) 索引重读改到的那几把, 就地写回: 每次 release 读关联表的行数只跟这把令牌的关联数走。

const LINKS = 188;
const CONNS = ["c1", "c2", "c3"];
const links = (raw: SqlStorage) => raw.exec<Record<string, string>>("SELECT grant, conn, tok, ws, base, sealed, u AS owner FROM p_hengxin666_hxoa_links ORDER BY grant, conn, tok").toArray().map((r) => ({ ...r }));
const LINK_TABLE = /p_hengxin666_hxoa_links\b/;

function seed(): { raw: SqlStorage; grants: string[] } {
  const raw = memSql();
  const w = new MappingStore(raw);
  const grants: string[] = [];
  for (let i = 0; i < LINKS; i++) {
    const g = `g${String(Math.floor(i / 2)).padStart(3, "0")}`;
    if (!grants.includes(g)) grants.push(g);
    w.link({ grant: g, conn: CONNS[i % CONNS.length]!, tok: `t${i}`, ws: `w${i % 4}`, base: "b", sealed: "" }, i % 5 ? "u1" : "u2");
  }
  w.linksByGrant(grants[0]!);
  for (const c of CONNS) w.linkOf(c, "t0");
  return { raw, grants };
}

/** 一次 release (删除): 冷唤醒, 吊销切点读这把令牌的关联再 unlink, 然后每条接入来一次心跳。 */
function release(raw: SqlStorage, grant: string, toks: string[]): number {
  const m = meteredSql(raw);
  const s = new MappingStore(m.sql);
  m.reset();
  if (s.linksByGrant(grant).length) s.unlink(grant);
  for (const c of CONNS) for (const t of toks) s.linkOf(c, t);
  return m.rowsRead(LINK_TABLE);
}

test("35 次 release (中间穿插新颁发) 读关联表的行数: 每次只读这把令牌的关联, 不随关联总数走", () => {
  const { raw, grants } = seed();
  let total = 0;
  const per: number[] = [];
  for (let i = 0; i < 35; i++) {
    const g = grants[i]!;
    const toks = links(raw).filter((l) => l.grant === g).map((l) => l.tok);
    const n = release(raw, g, toks);
    per.push(n);
    total += n;
    // 每隔几次有一把新颁发 (link 也会改关联)
    if (i % 3 === 0) new MappingStore(raw).link({ grant: `new${i}`, conn: "c1", tok: `nt${i}`, ws: "w0", base: "b", sealed: "" }, "u1");
  }
  console.log(`#1873 35 次 release 读 hxoa_links 共 ${total} 行, 每次最多 ${Math.max(...per)} 行 (关联 ${LINKS} 行)`);
  assert.ok(Math.max(...per) <= 6, `每次最多读 6 行, 实际 ${Math.max(...per)}`);
  assert.ok(total <= Math.floor(6597 * 0.2), `35 次合计压到原来两成内, 实际 ${total}`);
});

test("增量写回的整份与 conn_tok 和整读重算一致 (加, 撤单把, 删授权, 清账号, 按工作区挑)", () => {
  const { raw, grants } = seed();
  const check = (why: string) => {
    const s = new MappingStore(raw);
    const all = links(raw);
    for (const g of [...new Set(all.map((l) => l.grant)), "none"]) assert.deepEqual(s.linksByGrant(g), all.filter((l) => l.grant === g), `${why} ${g}`);
    for (const l of all) {
      const first = all.filter((x) => x.conn === l.conn && x.tok === l.tok).map((x) => x.grant).sort()[0];
      assert.equal(s.linkOf(l.conn, l.tok)?.grant, first, `${why} 心跳 ${l.conn} ${l.tok}`);
    }
    for (const c of CONNS) for (const ws of ["w0", "w1", "w2", "w3"]) assert.deepEqual(s.linksOnWs(c, ws), all.filter((l) => l.conn === c && l.ws === ws), `${why} 工作区 ${c} ${ws}`);
    // 与从零整读重算一致
    raw.exec("DELETE FROM p_hengxin666_hxoa_link_all");
    raw.exec("DELETE FROM p_hengxin666_hxoa_conn_tok");
    const fresh = new MappingStore(raw);
    for (const g of grants) assert.deepEqual(fresh.linksByGrant(g), s.linksByGrant(g), `${why} 重算 ${g}`);
  };
  const w = new MappingStore(raw);
  w.link({ grant: grants[1]!, conn: "c1", tok: "t0", ws: "w0", base: "b", sealed: "" }, "u1");
  check("同令牌两把授权");
  w.dropLink(grants[0]!, "c1", "t0");
  check("撤单把 (令牌转给下一把授权)");
  w.unlink(grants[2]!);
  check("删授权");
  assert.equal(w.purge("u2") > 0, true);
  check("清账号");
  assert.equal(links(raw).some((l) => l.owner === "u2"), false);
});

test("清账号只读他的关联, 不清空别人的 conn_tok", () => {
  const { raw } = seed();
  const m = meteredSql(raw);
  const s = new MappingStore(m.sql);
  const mine = links(raw).filter((l) => l.owner === "u2").length;
  m.reset();
  s.purge("u2");
  assert.ok(m.rowsRead(LINK_TABLE) <= mine * 2 + CONNS.length, `只按 u 读他那 ${mine} 行与改到的令牌, 实际 ${m.rowsRead(LINK_TABLE)}`);
  assert.equal(m.rowsWritten(/conn_tok/) <= CONNS.length, true);
  assert.equal(raw.exec("SELECT COUNT(*) AS n FROM p_hengxin666_hxoa_conn_tok").toArray()[0]!.n, CONNS.length, "别的接入的 conn_tok 还在");
});
