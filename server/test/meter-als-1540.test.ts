import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { PERSIST_MS, SqlMeter } from "../src/sql-meter";
import { meterHub } from "../src/sql-meter-hub";
import { memSql } from "./sql";

// #1540: 当前入口原来是全局一个变量, 每天的清理 cron 中途 await 时有请求进来, 后面的读写全记到那个请求名下; 改成按发起它的入口记账

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NOW = Date.parse("Fri 2026-12-25 7:30 PM UTC (UTC+00:00)");
// 入口包装里 leave 用 Date.now(), 不冻住时钟则过了 12-25 当天就和 NOW 不在同一天 (计量按 UTC 日换份)
beforeEach(() => mock.timers.enable({ apis: ["Date"], now: NOW }));
afterEach(() => mock.timers.reset());

function setup() {
  const kv = new Map<string, unknown>();
  const sql = memSql();
  const raw = { sql, get: async (k: string) => structuredClone(kv.get(k)), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async () => true } as unknown as DurableObjectStorage;
  const meter = new SqlMeter(PERSIST_MS, { get: async () => null, put: async () => undefined });
  const store = meter.wrap(raw);
  store.sql.exec("CREATE TABLE big (id INTEGER PRIMARY KEY)");
  for (let i = 0; i < 50; i++) store.sql.exec("INSERT INTO big (id) VALUES (?)", i);
  store.sql.exec("CREATE TABLE small (id INTEGER PRIMARY KEY)");
  store.sql.exec("INSERT INTO small (id) VALUES (1)");
  class Hub {
    readonly meter = meter;
    // 每天的清理: 先 await (KV, 网络), 再整读
    async mailPrune(): Promise<number> {
      await wait(20);
      await Promise.resolve();
      return store.sql.exec("SELECT id FROM big").toArray().length;
    }
    // 开议题: 读一行
    async topic(): Promise<number> {
      return store.sql.exec("SELECT id FROM small").toArray().length;
    }
  }
  meterHub(Hub, ["mailPrune", "topic"]);
  return { hub: new Hub(), meter };
}

// 内存 SQLite 不报读行数, 按返回行数比
const readsOf = (rows: { entry: string; stmt: string; ret?: number }[], entry: string, stmt: string) => rows.filter((x) => x.entry === entry && x.stmt.includes(stmt)).reduce((n, x) => n + (x.ret ?? 0), 0);

test("cron 中途 await 时请求进来: cron 之后的整读仍记在 cron 名下, 请求只记自己的一行", async () => {
  const { hub, meter } = setup();
  const cron = hub.mailPrune();
  await wait(5);
  assert.equal(await hub.topic(), 1);
  assert.equal(await cron, 50);
  const r = await meter.report(NOW);
  assert.equal(readsOf(r.rows, "rpc mailPrune", "FROM big"), 50, "整读记在 cron 名下");
  assert.equal(readsOf(r.rows, "rpc topic", "FROM big"), 0, "不记到后进来的请求");
  assert.equal(readsOf(r.rows, "rpc topic", "FROM small"), 1);
  assert.equal(r.entries["rpc mailPrune"], 1);
  assert.equal(r.entries["rpc topic"], 1);
});

test("两个入口交错多次 await: 各记各的; 入口外 (构造期) 的读写仍归 init", async () => {
  const { hub, meter } = setup();
  await Promise.all([hub.mailPrune(), wait(1).then(() => hub.topic()), wait(3).then(() => hub.topic()), hub.mailPrune()]);
  const r = await meter.report(NOW);
  assert.equal(readsOf(r.rows, "rpc mailPrune", "FROM big"), 100);
  assert.equal(readsOf(r.rows, "rpc topic", "FROM small"), 2);
  assert.equal(readsOf(r.rows, "rpc topic", "FROM big"), 0);
  assert.ok(r.rows.some((x) => x.entry === "init" && x.stmt.startsWith("INSERT INTO big")), "构造期建表写入仍归 init");
});
