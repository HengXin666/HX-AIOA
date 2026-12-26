import assert from "node:assert/strict";
import { test } from "node:test";
import { Directory } from "../src/accounts/directory";
import { GrantWsStore } from "../src/hxoa/grant-ws";
import { schemaVer } from "../src/schema-ver";
import { memSql } from "./sql";

// #1886: 写时作废整份 / 无索引整读的两处
// 1. 直授工作区 (grant_ws): 原来按表记稳定结果, 任何一把令牌的勾选或收回都作废全部令牌, 之后每把令牌各自重读 (线上 ×4,242 次, 21,170 行/天);
//    改成按令牌记, 只作废写到的那一把
// 2. lastSeen: MAX(seen) WHERE user = ? 没索引, 每次读这个账号全部会话 (线上 ×671 次, 18,117 行/天, 约 27 行/次); 加 (user, seen) 索引只读 1 行

const GRANTS = Array.from({ length: 20 }, (_, i) => `g${i}`);
const item = (i: number) => ({ key: `k${i}`, conn: "c", ws: `w${i}`, name: `n${i}`, host: "h", path: "/p" });

function lab() {
  const raw = memSql();
  let reads = 0;
  const counted = new Proxy(raw, {
    get(t, p) {
      if (p === "exec")
        return (q: string, ...b: SqlStorageValue[]) => {
          const cur = t.exec(q, ...b);
          if (/^\s*SELECT\b/i.test(q) && /grant_ws/.test(q)) reads += cur.toArray().length;
          return cur;
        };
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const wake = () => schemaVer({ sql: counted, transactionSync: <T>(fn: () => T) => fn() } as unknown as DurableObjectStorage, "d1").sql;
  return { wake, reads: () => reads, reset: () => void (reads = 0) };
}

/** 一轮: 某把令牌勾选一次, 然后每把令牌各被 ctx/me 问 3 遍。 */
function round(s: GrantWsStore, who: string, n: number) {
  s.set(who, "u1", [item(n), item(n + 1)]);
  for (let i = 0; i < 3; i++) for (const g of GRANTS) s.rows(g);
}

test("勾选一把令牌只让这一把重读, 别的令牌照用稳定结果; 结果与直接查库一致", () => {
  const l = lab();
  const s = new GrantWsStore(l.wake());
  for (const g of GRANTS) s.set(g, "u1", [item(0), item(1), item(2), item(3), item(4)]);
  for (const g of GRANTS) s.rows(g);
  l.reset();
  for (let r = 0; r < 10; r++) round(s, GRANTS[r % GRANTS.length]!, r);
  console.log(`#1886 grant_ws 10 轮 (每轮勾选 1 把 + 20 把各问 3 遍) 读 ${l.reads()} 行`);
  assert.ok(l.reads() <= 10 * 2, `每轮只重读写到的那一把 (2 行), 实际 ${l.reads()}`);
  // 换唤醒: 读缓存行, 与库一致
  const again = new GrantWsStore(l.wake());
  for (const g of GRANTS) assert.deepEqual(again.rows(g), s.rows(g));
  s.drop("g3");
  assert.deepEqual(s.rows("g3"), []);
  assert.equal(new GrantWsStore(l.wake()).rows("g3").length, 0, "收回后新唤醒不读旧结果");
  s.purge("u1");
  for (const g of GRANTS) assert.deepEqual(s.rows(g), [], `清账号后 ${g} 不留旧结果`);
});

test("lastSeen 走 (user, seen) 索引, 结果不变", async () => {
  const sql = memSql();
  const d = new Directory(sql);
  const ids: string[] = [];
  for (let i = 0; i < 27; i++) ids.push(await d.createSession(i % 9 ? "u_owner" : "u_b", { name: `d${i}`, platform: "web" }, `r${i}`, 1000 + i));
  await d.rotate(ids[3]!, "rx", 5000);
  assert.equal(d.lastSeen("u_owner"), 5000);
  assert.equal(d.lastSeen("u_b"), 1018);
  assert.equal(d.lastSeen("none"), 0);
  const plan = sql.exec<{ detail: string }>("EXPLAIN QUERY PLAN SELECT MAX(seen) AS seen FROM acct_session WHERE user = ?", "u_owner").toArray().map((r) => r.detail).join(" ");
  assert.match(plan, /acct_session_seen/, plan);
});
