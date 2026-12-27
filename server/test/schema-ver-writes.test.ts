import assert from "node:assert/strict";
import { test } from "node:test";
import { schemaVer, settleSchema, stable } from "../src/schema-ver";
import { memSql } from "./sql";

// #schemaver-noise: 标记表的增删改只在真写了行时作废稳定结果, 作废与同一轮里的重查合成一次 schema_ver 写

function lab() {
  const sql = memSql();
  let verWrites = 0;
  let reads = 0;
  const counted = new Proxy(sql, {
    get(t, p) {
      if (p === "exec")
        return (q: string, ...b: SqlStorageValue[]) => {
          const cur = t.exec(q, ...b);
          if (/INTO schema_ver/i.test(q)) verWrites += cur.rowsWritten;
          if (/^\s*SELECT\b/i.test(q) && !/schema_ver|pragma_table_info/.test(q)) reads++;
          return cur;
        };
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const storage = () => schemaVer({ sql: counted, transactionSync: <T>(fn: () => T) => fn() } as unknown as DurableObjectStorage, "d1");
  const wake = () => storage().sql;
  return { sql, wake, storage, verWrites: () => verWrites, reads: () => reads };
}

const Q = "SELECT 1 FROM flag WHERE k = ?";
const tick = () => new Promise<void>((r) => queueMicrotask(r));

async function warm() {
  const l = lab();
  l.sql.exec("CREATE TABLE flag (k TEXT PRIMARY KEY)");
  l.sql.exec("INSERT INTO flag (k) VALUES ('x')");
  const a = l.wake();
  stable(a, "flag", Q, "x");
  await tick();
  const base = l.verWrites();
  return { l, sql: l.wake(), base };
}

test("没写到行的增删改不作废, 不写 schema_ver", async () => {
  const { l, sql, base } = await warm();
  assert.equal(stable(sql, "flag", Q, "x").length, 1);
  sql.exec("INSERT INTO flag (k) VALUES (?) ON CONFLICT DO NOTHING", "x");
  sql.exec("DELETE FROM flag WHERE k = ?", "nope");
  assert.equal(stable(sql, "flag", Q, "x").length, 1);
  await tick();
  assert.equal(l.verWrites() - base, 0);
  assert.equal(l.reads(), 1, "缓存仍有效, 不重查");
});

test("真写了行: 作废, 重查结果对, 同一轮只写一次 schema_ver", async () => {
  const { l, sql, base } = await warm();
  sql.exec("INSERT INTO flag (k) VALUES (?) ON CONFLICT DO NOTHING", "y");
  assert.equal(stable(sql, "flag", Q, "y").length, 1, "写过的表重查");
  await tick();
  assert.equal(l.verWrites() - base, 1);
  assert.equal(stable(l.wake(), "flag", Q, "y").length, 1, "新唤醒用写回的缓存");
  assert.equal(l.reads(), 2);
});

test("RETURNING 的增删改照旧先作废", async () => {
  const { sql } = await warm();
  sql.exec("DELETE FROM flag WHERE k = ? RETURNING k", "x").toArray();
  assert.equal(stable(sql, "flag", Q, "x").length, 0);
});

test("作废后没人重查: 这一轮结束也写回, 新唤醒不拿旧结果", async () => {
  const { l, sql } = await warm();
  sql.exec("DELETE FROM flag WHERE k = ?", "x");
  await tick();
  assert.equal(stable(l.wake(), "flag", Q, "x").length, 0);
});

test("init 跑完后新查到的键只留内存, 随下一次必要的写一起落库", async () => {
  const l = lab();
  l.sql.exec("CREATE TABLE flag (k TEXT PRIMARY KEY)");
  l.sql.exec("CREATE TABLE other (k TEXT PRIMARY KEY)");
  for (const k of ["a", "b", "c"]) l.sql.exec("INSERT INTO flag (k) VALUES (?)", k);
  const s = l.storage();
  stable(s.sql, "other", "SELECT k FROM other", );
  await tick();
  const base = l.verWrites();
  settleSchema(s);
  for (const k of ["a", "b", "c"]) stable(s.sql, "flag", Q, k);
  stable(s.sql, "flag", Q, "a");
  await tick();
  assert.equal(l.verWrites() - base, 0, "请求里新查到的键不单独写");
  assert.equal(l.reads(), 4, "同一实例里命中内存");
  s.sql.exec("INSERT INTO other (k) VALUES ('z')");
  await tick();
  assert.equal(l.verWrites() - base, 1, "作废那次写把内存里的一起带上");
  const reads = l.reads();
  assert.equal(stable(l.wake(), "flag", Q, "b").length, 1);
  assert.equal(l.reads(), reads, "新唤醒命中带上的结果");
});

test("init 跑完后还没打的标记: 查无此行只留内存, 打上标记不为作废写 schema_ver, 新唤醒查得到", async () => {
  const l = lab();
  l.sql.exec("CREATE TABLE flag (k TEXT PRIMARY KEY)");
  const s = l.storage();
  settleSchema(s);
  const a = s.sql;
  assert.equal(stable(a, "flag", Q, "n").length, 0);
  await tick();
  const base = l.verWrites();
  assert.equal(stable(a, "flag", Q, "n").length, 0, "同一实例命中内存");
  assert.equal(l.reads(), 1);
  a.exec("INSERT INTO flag (k) VALUES (?) ON CONFLICT DO NOTHING", "n");
  assert.equal(stable(a, "flag", Q, "n").length, 1, "打上后立刻读到");
  await tick();
  assert.equal(l.verWrites() - base, 0, "作废的只在内存, 重查到的随下一次必要的写落库");
  assert.equal(stable(l.wake(), "flag", Q, "n").length, 1);
});

test("作废后同一轮重查回一样的结果 (#1898): 整份和库里那行一样, 不重写 schema_ver", async () => {
  const { l, sql, base } = await warm();
  sql.exec("INSERT INTO flag (k) VALUES (?)", "y");
  sql.exec("DELETE FROM flag WHERE k = ?", "y");
  assert.equal(stable(sql, "flag", Q, "x").length, 1, "作废后重查");
  await tick();
  assert.equal(l.verWrites() - base, 0, "重查回的与库里一样, 不写");
  const reads = l.reads();
  assert.equal(stable(l.wake(), "flag", Q, "x").length, 1);
  assert.equal(l.reads(), reads, "新唤醒照旧命中库里那行");
  sql.exec("INSERT INTO flag (k) VALUES (?)", "z");
  assert.equal(stable(sql, "flag", Q, "z").length, 1);
  await tick();
  assert.equal(l.verWrites() - base, 1, "真变了照写");
});
