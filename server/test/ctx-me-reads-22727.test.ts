import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, Mapping } from "@hx-aioa/protocol";
import { GrantWsStore } from "../src/hxoa/grant-ws";
import { MappingStore } from "../src/hxoa/mapping";
import { HT } from "../src/hxoa/tables";
import { schemaVer, settleSchema } from "../src/schema-ver";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #22727: GET /ctx/me 每次读 grant_ws 3 遍 (5 行一遍), 映射 3 行, 游标头 2 行, 合计约 20 行;
// 改后同一实例第二次起这三样都不读库, 写了立刻读到新值。读行按 CF rowsRead 口径近似为语句返回的行数
const BEFORE = { grantWsPerCall: 3, mappingPerCall: 1, headPerCall: 2 };
const CALLS = 50;

function lab() {
  const sql = memSql();
  const reads: { q: string; n: number }[] = [];
  const counted = new Proxy(sql, {
    get(t, p) {
      if (p === "exec")
        return (q: string, ...b: SqlStorageValue[]) => {
          const cur = t.exec(q, ...b);
          if (!/^\s*SELECT\b/i.test(q) || /schema_ver|pragma_table_info|sqlite_master/.test(q)) return cur;
          const rows = cur.toArray();
          reads.push({ q, n: Math.max(rows.length, 1) });
          return { toArray: () => rows, one: () => rows[0], [Symbol.iterator]: () => rows[Symbol.iterator](), rowsRead: rows.length, rowsWritten: 0 } as unknown as typeof cur;
        };
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const storage = schemaVer({ sql: counted, transactionSync: <T>(fn: () => T) => fn() } as unknown as DurableObjectStorage, "d1", true);
  const ws = new GrantWsStore(storage.sql);
  const maps = new MappingStore(storage.sql);
  const store = new EventStore(storage.sql, (fn) => fn());
  settleSchema(storage);
  const of = (re: RegExp) => reads.filter((r) => re.test(r.q));
  return { sql: storage.sql, ws, maps, store, q: (re: RegExp) => of(re).length, rows: (re: RegExp) => of(re).reduce((s, r) => s + r.n, 0) };
}

const GWS = new RegExp(`FROM ${HT.grantWs} WHERE grant = \\?`);
const MAP = new RegExp(`FROM ${HT.mapping} WHERE skey IN`);
const HEAD = /MAX\((seq|rev)\)/;
const item = (key: string) => ({ key, conn: "c1", ws: key, name: key, host: "VPS", path: `/w/${key}` });
const msg = (id: string): Envelope => ({ id, ts: 1, kind: "event", source: { id: "u1", name: "u1" }, channel: "1001", priority: "happening", data: { title: id } }) as unknown as Envelope;

test(`直授工作区: ${CALLS} 次 ctx/me 改前读 ${CALLS * BEFORE.grantWsPerCall} 遍, 改后只读 1 遍; 勾选或收回立刻读到新值`, () => {
  const l = lab();
  l.ws.set("g1", "u1", ["a", "b", "c", "d", "e"].map(item));
  const before = l.q(GWS);
  for (let i = 0; i < CALLS * BEFORE.grantWsPerCall; i++) assert.equal(l.ws.rows("g1").length, 5);
  assert.equal(l.q(GWS) - before, 1);
  l.ws.set("g1", "u1", [item("a")]);
  assert.deepEqual(l.ws.rows("g1").map((r) => r.key), ["a"], "勾选后立刻读到");
  l.ws.dropWs("c1", "a");
  assert.equal(l.ws.rows("g1").length, 0, "收回后立刻读到");
  assert.equal(l.ws.binds("g1").length, 0);
  assert.equal(l.ws.has("g1", "u1", { conn: "c1", ws: "a" }), false);
});

test(`映射: ${CALLS} 次解析改前读 ${CALLS * BEFORE.mappingPerCall} 遍, 改后 1 遍; 改映射立刻生效`, () => {
  const l = lab();
  const m = { id: "m1", scope: { kind: "room", channel: "1001" }, owner: "u1", created: 1, binds: [{ conn: "c1", ws: "a" }] } as unknown as Mapping;
  l.maps.put(m);
  const before = l.q(MAP);
  for (let i = 0; i < CALLS; i++) assert.equal(l.maps.candidates({ channel: "1001" } as never).length, 1);
  assert.equal(l.q(MAP) - before, 1);
  l.maps.put({ ...m, binds: [{ conn: "c1", ws: "b" }] } as Mapping);
  assert.equal(l.maps.candidates({ channel: "1001" } as never)[0]?.binds[0]?.ws, "b");
  l.maps.clear(m.scope);
  assert.equal(l.maps.candidates({ channel: "1001" } as never).length, 0);
});

test(`游标头: ${CALLS} 次改前读 ${CALLS * BEFORE.headPerCall} 行, 改后只读一回; 新消息与原地落定跟着推, 删行重读`, () => {
  const l = lab();
  const a = l.store.put(msg("m1"));
  const before = l.rows(HEAD);
  for (let i = 0; i < CALLS; i++) assert.equal(l.store.head(), a.seq);
  assert.equal(l.rows(HEAD) - before, BEFORE.headPerCall, "只在第一次读两条 MAX");
  const b = l.store.put(msg("m2"));
  assert.equal(l.store.head(), b.seq, "新消息推头不读库");
  assert.equal(l.rows(HEAD) - before, BEFORE.headPerCall);
  l.store.clearGroup("1001", b.seq);
  assert.equal(l.store.head(), b.seq, "删的不是最新一条, 重读后头不变");
  l.store.clearGroup("1001", b.seq + 1);
  assert.equal(l.store.head(), 0, "全删了头回到 0");
});
