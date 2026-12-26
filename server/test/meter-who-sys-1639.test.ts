import assert from "node:assert/strict";
import { test } from "node:test";
import { PERSIST_MS, SqlMeter } from "../src/sql-meter";
import { inCall } from "../src/sql-meter-day";
import { WHO_OWNER, WHO_SYSTEM, whoOfUid } from "../src/sql-meter-who";
import { memSql } from "./sql";

// #1639: 系统桶按所属令牌拆; "谁" 跟着调用 (AsyncLocalStorage) 走, 并发入口交错不串, 不新增落库

const NOW = Date.parse("Fri 2026-12-25 8:10 PM UTC (UTC+00:00)");
const AT = Date.parse("Fri 2026-12-25 8:00 PM UTC (UTC+00:00)");

// 游标带 rowsRead / rowsWritten (按返回行与改动行算), 计量按它记
function sqlWithRows(): SqlStorage {
  const base = memSql();
  return {
    exec(q: string, ...b: SqlStorageValue[]) {
      const cur = base.exec(q, ...b);
      const rows = cur.toArray();
      return { toArray: () => rows, one: () => cur.one(), rowsRead: rows.length, rowsWritten: cur.rowsWritten };
    },
  } as unknown as SqlStorage;
}

function meter() {
  const kv = new Map<string, unknown>();
  let puts = 0;
  const s = { sql: sqlWithRows(), get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void (puts++, kv.set(k, structuredClone(v))), delete: async () => true } as unknown as DurableObjectStorage;
  const m = new SqlMeter(PERSIST_MS, { get: async () => null, put: async () => undefined });
  const store = m.wrap(s);
  store.sql.exec("CREATE TABLE t (id INTEGER PRIMARY KEY)");
  for (let i = 0; i < 10; i++) store.sql.exec("INSERT INTO t (id) VALUES (?)", i);
  return { m, store, puts: () => puts };
}

const readAll = (store: DurableObjectStorage) => store.sql.exec("SELECT id FROM t").toArray();


const tick = () => new Promise((r) => setTimeout(r, 1));

test("并发入口: 回调 await 期间别的入口鉴权, 回调之后的读写仍归回调的令牌 (#1639)", async () => {
  const { m, store, puts } = meter();
  const hook = m.enter("POST /api/v1/cloud-agent/hook/:id");
  const a = inCall(hook, async () => {
    m.as(WHO_OWNER);
    await tick();
    m.as("ctx:ctx_hy", "衡钰");
    await tick();
    readAll(store);
  });
  const send = m.enter("POST /api/v1/ctx/send");
  const b = inCall(send, async () => {
    m.as("ctx:ctx_neko", "NeKo-PM");
    await tick();
    readAll(store);
    readAll(store);
  });
  await Promise.all([a, b]);
  m.span(hook);
  m.span(send);
  await m.leave(NOW);
  const r = await m.report(NOW + 1);
  const by = r.byWho!;
  assert.equal(by["ctx:ctx_hy"]?.r, 10, "回调读到的 10 行归衡钰");
  assert.equal(by["ctx:ctx_neko"]?.r, 20, "send 读到的 20 行归 NeKo-PM, 没串进回调");
  assert.equal(by["ctx:ctx_hy"]?.n, 1);
  assert.equal(by["ctx:ctx_neko"]?.n, 1);
  assert.equal(by[WHO_OWNER]?.n ?? 0, 0, "先归账号再归令牌: 次数挪走不重复算");
  assert.equal(Object.values(by).reduce((n, x) => n + x.r, 0), r.rowsRead, "各 谁 行读之和 = 合计");
  assert.equal(puts(), 1, "不新增落库");
});

test("一次闹钟逐条归属: 两个桥接回合各归各的令牌, 没对上令牌的归账号 (#1639)", async () => {
  const { m, store } = meter();
  const alarm = m.enter("alarm");
  await inCall(alarm, async () => {
    m.relabel("alarm cloud-agent");
    m.as("ctx:ctx_1");
    readAll(store);
    await tick();
    m.as("ctx:ctx_2");
    readAll(store);
    readAll(store);
    m.as(whoOfUid("u_owner", "u_owner"));
    readAll(store);
  });
  m.span(alarm);
  await m.leave(NOW);
  const by = (await m.report(NOW + 1)).byWho!;
  assert.equal(by["ctx:ctx_1"]?.r, 10);
  assert.equal(by["ctx:ctx_2"]?.r, 20);
  assert.equal(by[WHO_OWNER]?.r, 10);
  assert.ok(!by[WHO_SYSTEM]?.top.some((t) => t.entry.startsWith("alarm")), "闹钟的读写不再落系统");
});

test("账号对应的 谁: 主人 owner, 子号 user:id (#1639)", () => {
  assert.equal(whoOfUid("u_1", "u_1"), WHO_OWNER);
  assert.equal(whoOfUid("u_2", "u_1"), "user:u_2");
});
