import assert from "node:assert/strict";
import { test } from "node:test";
import { PLUGIN_WRITE_QUOTA } from "@hx-aioa/protocol";
import { pluginParam } from "../src/api";
import { mergeReports } from "../src/ctx/cf-cover";
import { meterOf, pluginUse, SqlMeter } from "../src/sql-meter";
import { memSql } from "./sql";

// #1191: SQL 计量按插件分, 每插件每日写配额先只记不拦
function fakeStorage() {
  const kv = new Map<string, unknown>();
  return { sql: memSql(), get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => kv.delete(k) } as unknown as DurableObjectStorage;
}

test("插件拿到的存储: 语句与 KV 记在插件名下, 内核自己的不带; 同一插件拿到的是同一个代理", async () => {
  const m = new SqlMeter();
  const store = m.wrap(fakeStorage());
  assert.equal(meterOf(store), m);
  const gh = m.tagged("hengxin666.github");
  assert.equal(m.tagged("hengxin666.github"), gh);
  m.enter("cron halfHourly");
  store.sql.exec("CREATE TABLE t (a)");
  gh.sql.exec("INSERT INTO t VALUES (1)");
  gh.sql.exec("INSERT INTO t VALUES (2)");
  m.tagged("hengxin666.bgm").sql.exec("SELECT * FROM t").toArray();
  await gh.put("k", 1);
  store.sql.exec("SELECT * FROM t").toArray();
  const rep = await m.report();
  const by = Object.fromEntries((rep.plugins ?? []).map((p) => [p.id, p]));
  assert.equal(by["hengxin666.github"]!.w, 3, "两条插入 + 一次 KV 写");
  assert.equal(by["hengxin666.bgm"]!.n, 1, "单测的 memSql 不报 rowsRead, 看执行次数");
  assert.ok(rep.rows.some((r) => !r.plugin && r.stmt === "SELECT * FROM t"), "内核语句不带插件");
  assert.ok(rep.rows.some((r) => r.plugin === "hengxin666.bgm" && r.stmt === "SELECT * FROM t"), "同一语句按插件分行");
});

test("插件路由整个入口记在插件名下, 下一个入口清掉", async () => {
  const m = new SqlMeter();
  const store = m.wrap(fakeStorage());
  store.sql.exec("CREATE TABLE t (a)");
  m.enter("GET /api/v1/pdata/{plugin}/{coll}");
  m.tag("hengxin666.todo");
  store.sql.exec("INSERT INTO t VALUES (1)");
  m.enter("GET /x");
  store.sql.exec("INSERT INTO t VALUES (2)");
  const rep = await m.report();
  assert.deepEqual(rep.plugins?.map((p) => [p.id, p.w]), [["hengxin666.todo", 1]]);
});

test("路由模板取插件 id: pdata 与 plugin-view 等认, plugin-allow 等的 id 不是插件", () => {
  const ex = (s: string[]) => Object.assign(["x", ...s], { index: 0, input: "" }) as RegExpExecArray;
  assert.equal(pluginParam("/api/v1/pdata/{plugin}/{coll}", ex(["hengxin666.todo", "items"])), "hengxin666.todo");
  assert.equal(pluginParam("/api/v1/plugin-view/{id}/{view}", ex(["hengxin666.bgm", "home"])), "hengxin666.bgm");
  assert.equal(pluginParam("/api/v1/plugin-allow/{id}", ex(["a1"])), "");
  assert.equal(pluginParam("/api/v1/chats/{channel}", ex(["c"])), "");
});

test("配额: 写超过每日配额标 over, 合并多个实例后照样按插件加", () => {
  const rows = [
    { entry: "a", stmt: "s", n: 1, r: 10, w: PLUGIN_WRITE_QUOTA, plugin: "p1" },
    { entry: "b", stmt: "s", n: 1, r: 1, w: 1, plugin: "p1" },
    { entry: "c", stmt: "s", n: 1, r: 5, w: 5, plugin: "p2" },
    { entry: "d", stmt: "s", n: 1, r: 100, w: 100 },
  ];
  const use = pluginUse(rows);
  assert.deepEqual(use.map((u) => [u.id, u.w, u.over]), [["p1", PLUGIN_WRITE_QUOTA + 1, true], ["p2", 5, false]]);
  const base = { day: "d", since: 0, at: 0, wakes: 0, entries: {}, rowsRead: 0, rowsWritten: 0, rows: [] };
  const merged = mergeReports({ ...base, rows: rows.slice(0, 2) }, [{ name: "w", rep: { ...base, rows: rows.slice(2) } }]);
  assert.deepEqual(merged.plugins?.map((u) => u.id), ["p1", "p2"]);
});
