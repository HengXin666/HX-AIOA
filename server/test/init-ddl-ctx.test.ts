import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore } from "../src/ctx/store";
import { lateDdl, schemaVer, settleSchema } from "../src/schema-ver";
import { memSql } from "./sql";

// #1828 外接令牌表 (ctxSchema, 含发送记录用的 ctx_bridge_gat) 只在第一次唤醒的 init 里进库; 之后冷唤醒 0 条, init 之后按网关取发送记录也不建索引

const DDL = /^\s*(CREATE|ALTER|DROP)\b/i;
const GAT = "CREATE INDEX IF NOT EXISTS ctx_bridge_gat";
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** 一个 DO 的库: 每次 wake 是一次冷唤醒 (新的 SchemaVer, hold 到 settle); ran 记真进库的结构变更。 */
function lab() {
  const raw = memSql();
  const ran: string[] = [];
  const counted = new Proxy(raw, {
    get(t, p) {
      if (p === "exec") return (q: string, ...b: SqlStorageValue[]) => (DDL.test(q) && ran.push(q), t.exec(q, ...b));
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const wake = (epoch = "v1") => schemaVer({ sql: counted, transactionSync: <T>(fn: () => T) => fn() } as unknown as DurableObjectStorage, epoch, true);
  return { ran, wake };
}

test("ctx_bridge_gat 只在第一次唤醒建一次: 之后三次冷唤醒 init 0 条结构变更, 换部署也不重建", async () => {
  const l = lab();
  const s0 = l.wake();
  const first = new CtxStore(s0.sql);
  for (let i = 0; i < 60; i++) first.bridge({ gid: `g${i % 3}`, seq: i, room: "r", gateway: "gw", mid: `m${i}`, state: "replied", reason: "", at: NOW - i * 60_000, done: 0 });
  settleSchema(s0);
  await tick();
  assert.equal(l.ran.filter((q) => q.startsWith(GAT)).length, 1, "第一次唤醒建了一次");
  for (const epoch of ["v1", "v1", "v2"]) {
    l.ran.length = 0;
    const w = l.wake(epoch);
    const store = new CtxStore(w.sql);
    settleSchema(w);
    assert.deepEqual(l.ran, [], `冷唤醒 (部署 ${epoch}) 里没有进库的结构变更`);
    assert.equal(store.bridgesOn("gw", NOW - DAY, 50).length, 50);
    assert.deepEqual(lateDdl(w), [], "init 之后按网关取发送记录不建索引");
    await tick();
  }
});
