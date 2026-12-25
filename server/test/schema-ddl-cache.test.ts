import assert from "node:assert/strict";
import { test } from "node:test";
import { schemaVer, stable } from "../src/schema-ver";
import { memSql } from "./sql";

// #1448 SchemaVer 的建删存在性记录: 什么时候跳过, 什么时候作废重跑

const tick = () => new Promise<void>((r) => queueMicrotask(r));

function lab() {
  const sql = memSql();
  const ran: string[] = [];
  const counted = new Proxy(sql, {
    get(t, p) {
      if (p === "exec") return (q: string, ...b: SqlStorageValue[]) => (/^\s*(CREATE|DROP|ALTER)\b/i.test(q) && ran.push(q), t.exec(q, ...b));
      return Reflect.get(t, p, t) as unknown;
    },
  });
  let epoch = "v1";
  const wake = () => schemaVer({ sql: counted } as unknown as DurableObjectStorage, epoch).sql;
  const names = (type: string) => sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = ? ORDER BY name", type).toArray().map((r) => r.name);
  return { sql, ran, wake, names, deploy: (v: string) => (epoch = v) };
}

const T = "CREATE TABLE IF NOT EXISTS t (a TEXT)";
const I = "CREATE INDEX IF NOT EXISTS t_a ON t (a)";
const GONE = "DROP TABLE IF EXISTS old";

test("执行过一次的建删语句, 下次唤醒不再进库", async () => {
  const l = lab();
  const w1 = l.wake();
  for (const q of [T, I, GONE]) w1.exec(q);
  await tick();
  l.ran.length = 0;
  const w2 = l.wake();
  for (const q of [T, I, GONE]) w2.exec(q);
  assert.deepEqual(l.ran, []);
  assert.deepEqual(l.names("index"), ["t_a"]);
});

test("本 DO 删索引, 删表, 改名都作废相关记录, 下次照常建", async () => {
  const l = lab();
  const s = l.wake();
  s.exec(T);
  s.exec(I);
  s.exec("DROP INDEX t_a");
  l.ran.length = 0;
  s.exec(T);
  s.exec(I);
  assert.deepEqual(l.ran, [I], "索引被删后重建, 表没动");
  s.exec("DROP TABLE t");
  l.ran.length = 0;
  s.exec(T);
  s.exec(I);
  assert.deepEqual(l.ran, [T, I], "删表后表与它的索引都重建");
  s.exec("ALTER TABLE t RENAME TO u");
  l.ran.length = 0;
  s.exec(T);
  assert.deepEqual(l.ran, [T]);
  assert.ok(l.names("table").includes("t") && l.names("table").includes("u"));
});

test("已删的表又被建出来: 再跑 DROP IF EXISTS 要真删", async () => {
  const l = lab();
  const s = l.wake();
  s.exec(GONE);
  s.exec("CREATE TABLE IF NOT EXISTS old (a TEXT)");
  s.exec(GONE);
  assert.ok(!l.names("table").includes("old"));
  s.exec("CREATE TABLE old (a TEXT)");
  s.exec(GONE);
  assert.ok(!l.names("table").includes("old"));
});

test("换部署不重跑记过的建删语句 (#1473); 新部署新增的语句照常进库一次", async () => {
  const l = lab();
  const w1 = l.wake();
  for (const q of [T, I, GONE]) w1.exec(q);
  await tick();
  l.deploy("v2");
  l.ran.length = 0;
  const s = l.wake();
  for (const q of [T, I, GONE]) s.exec(q);
  assert.deepEqual(l.ran, [], "换部署后第一次唤醒 0 条");
  const NEW = "CREATE UNIQUE INDEX IF NOT EXISTS t_a2 ON t (a)";
  s.exec(NEW);
  assert.deepEqual(l.ran, [NEW]);
  await tick();
  l.ran.length = 0;
  l.wake().exec(NEW);
  assert.deepEqual(l.ran, []);
  assert.deepEqual(l.names("index"), ["t_a", "t_a2"]);
});

test("换部署照样作废稳定结果, 存在性留着", async () => {
  const l = lab();
  const w = l.wake();
  w.exec(T);
  stable(w, "t", "SELECT a FROM t");
  await tick();
  const kinds = () => Object.values(JSON.parse(l.sql.exec<{ v: string }>("SELECT v FROM schema_ver WHERE k = 'pragma'").toArray()[0]!.v) as Record<string, { x?: 1; d?: 1 }>);
  assert.ok(kinds().some((h) => h.d) && kinds().some((h) => h.x));
  l.deploy("v2");
  l.ran.length = 0;
  const s = l.wake();
  s.exec(T);
  stable(s, "t", "SELECT a FROM t");
  await tick();
  assert.deepEqual(l.ran, [], "建表不再进库");
  assert.ok(kinds().some((h) => h.x), "存在性还在");
});

test("多条语句的字符串照常执行, 不记", async () => {
  const l = lab();
  const q = "CREATE TABLE IF NOT EXISTS m (a TEXT); CREATE INDEX IF NOT EXISTS m_a ON m (a)";
  const s = l.wake();
  l.ran.length = 0;
  try {
    s.exec(q);
  } catch {
    // node:sqlite 的 prepare 只认一条, 这里只看有没有交给库
  }
  assert.deepEqual(l.ran, [q]);
});
