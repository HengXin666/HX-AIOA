import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";
import { fakeD1 } from "./d1-fake";

// #1480: 新库首次唤醒先建表再读 (不对还没建的表发查询, workerd 会记成未捕获异常); Hub 记下后冷唤醒不再发建表语句
const { TODO_PLUGIN } = await import("@hx-aioa/protocol");
const { PDataStore } = await import("../src/plugins/pdata");
const { TODO_AT } = await import("../src/plugins/todo-remind");

const kinds = (log: { sql: string }[]) => log.map((s) => (/^\s*create/i.test(s.sql) ? "create" : /^\s*select/i.test(s.sql) ? "select" : "other"));

test("首次装入: 建表在第一条读之前; 同一个 Hub 再冷唤醒只读版本行", async () => {
  const d1 = fakeD1();
  const hub = memSql();
  hub.exec("CREATE TABLE IF NOT EXISTS ev_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
  const opts = { db: d1.d1, hub: "", plugins: [TODO_PLUGIN], cache: null };
  await new PDataStore(hub, { [TODO_PLUGIN]: TODO_AT }, opts).load();
  const first = kinds(d1.log);
  assert.ok(first.indexOf("create") >= 0 && first.indexOf("create") < first.indexOf("select"), first.join(","));
  d1.reset();
  await new PDataStore(hub, { [TODO_PLUGIN]: TODO_AT }, opts).load();
  assert.deepEqual(kinds(d1.log), ["select"]);
});
