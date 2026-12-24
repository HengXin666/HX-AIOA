import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore, type Bridge } from "../src/ctx/store";
import { CloudAgentHub } from "../src/cloud-agent/plugin";
import { WatchStore } from "../src/cloud-agent/watch";
import { SenderStore } from "../src/senders";
import { Timers } from "../src/timers";
import type { Env } from "../src/env";
import { memSql } from "./sql";

const DAY = 86_400_000;
const MIN = 60_000;
const NOW = 1_800_000_000_000;
// 工作状态的两条线, 同 service.ts refreshWork: at 之后转发的, done 之后落定的
const AT = NOW - 33 * MIN;
const DONE = NOW - 2 * MIN;

const row = (seq: number, b: Partial<Bridge>): Bridge => ({ gid: "g1", seq, room: "r1", gateway: "gw", mid: `m${seq}`, state: "replied", reason: "", at: NOW - DAY, done: NOW - DAY + MIN, ...b });

// 一个群里很多回合的历史, 加上此刻还开着的与刚落定的
function seeded() {
  const sql = memSql();
  const s = new CtxStore(sql);
  for (let i = 0; i < 300; i++) s.bridge(row(i, { at: NOW - 2 * DAY + i * MIN, done: NOW - 2 * DAY + i * MIN + 1000, state: i % 7 ? "replied" : "failed" }));
  s.bridge(row(1000, { state: "forwarded", at: NOW - 5 * MIN, done: 0 }));
  s.bridge(row(1001, { state: "watching", at: NOW - 3 * 3_600_000, done: NOW - 10 * MIN }));
  s.bridge(row(1002, { state: "failed", at: NOW - 3 * 3_600_000, done: NOW - MIN, reason: "坏了" }));
  s.bridge(row(1003, { state: "replied", at: NOW - 20 * MIN, done: NOW - 10 * MIN }));
  s.bridge(row(1004, { state: "queued", at: NOW - 5 * DAY, done: 0, room: "r2" }));
  s.bridge(row(1005, { state: "forwarded", at: NOW - 3 * DAY, done: NOW - 32 * MIN }));
  s.bridge(row(1006, { state: "forwarded", at: NOW - 3 * DAY, done: 0 }));
  s.bridge(row(1007, { state: "replied", at: NOW - 30 * MIN, done: NOW - 30 * MIN + 1000, room: "r3" }));
  return { sql, s };
}

// 改动前的写法: 按群整段读, 作对照
const OLD = "(at > ? OR done > ? OR (state IN ('watching', 'forwarded') AND done > ?) OR state = 'queued')";
const oldRoom = (sql: SqlStorage, room: string) => sql.exec<Bridge>(`SELECT * FROM ctx_bridge WHERE room = ? AND ${OLD} ORDER BY at`, room, AT, DONE, AT).toArray();
const oldRooms = (sql: SqlStorage) => sql.exec<{ room: string }>(`SELECT DISTINCT room FROM ctx_bridge WHERE ${OLD}`, AT, DONE, AT).toArray().map((r) => r.room).sort();

// 每条读 ctx_bridge 的语句的查询计划
function plans(sql: SqlStorage) {
  const out: string[][] = [];
  const wrapped = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*select/i.test(q) && /\bctx_bridge\b/.test(q)) out.push(sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail));
      return sql.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  return { sql: wrapped, out };
}

test("工作状态只读开着的与刚落定的转发, 结果同改动前", () => {
  const { sql, s } = seeded();
  const seqs = (rows: Bridge[]) => rows.map((r) => r.seq);
  for (const room of ["r1", "r2", "r3", "r9"]) assert.deepEqual(seqs(s.bridgeRoom(room, AT, DONE)), seqs(oldRoom(sql, room)), room);
  assert.deepEqual(s.bridgeRooms(AT, DONE).sort(), oldRooms(sql));
  assert.deepEqual(s.bridgeRooms(AT, DONE).sort(), ["r1", "r2", "r3"]);
  assert.deepEqual(s.queuedGrants(), ["g1"]);
});

test("工作状态与排队的查询走部分索引, 不扫群里的历史", () => {
  const { sql: base } = seeded();
  const { sql, out } = plans(base);
  const s = new CtxStore(sql);
  out.length = 0;
  s.bridgeRoom("r1", AT, DONE);
  s.bridgeRooms(AT, DONE);
  s.queuedGrants();
  const lines = out.flat();
  assert.equal(out.length, 3);
  assert.ok(lines.every((l) => !/^SCAN ctx_bridge$/.test(l) && !l.includes("ctx_bridge_room") && !l.includes("PRIMARY KEY")), lines.join("\n"));
  assert.ok(lines.some((l) => l.includes("ctx_bridge_open")) && lines.some((l) => l.includes("ctx_bridge_settled (done>?)")), lines.join("\n"));
});

test("每天的清理删掉一周前落定或早已超时的转发, 排队的与最近的留着", async () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  const g = await s.issue("u1", { kind: "local", name: "A", scope: { kind: "room", channel: "r1" }, perms: ["read"], ttlMs: 90 * DAY }, NOW - DAY);
  const mine = (seq: number, b: Partial<Bridge>) => s.bridge(row(seq, { gid: g.grant.id, ...b }));
  mine(1, { state: "replied", at: NOW - 9 * DAY, done: NOW - 9 * DAY });
  mine(2, { state: "failed", at: NOW - 8 * DAY, done: NOW - 8 * DAY });
  mine(3, { state: "forwarded", at: NOW - 9 * DAY, done: 0 });
  mine(4, { state: "watching", at: NOW - 9 * DAY, done: NOW - 2 * DAY });
  mine(5, { state: "queued", at: NOW - 9 * DAY, done: 0 });
  mine(6, { state: "replied", at: NOW - 6 * DAY, done: NOW - 6 * DAY });
  s.bridge(row(7, { gid: "gone", state: "replied", at: NOW - DAY, done: NOW - DAY }));
  s.prune(NOW);
  assert.deepEqual(sql.exec<{ seq: number }>("SELECT seq FROM ctx_bridge ORDER BY seq").toArray().map((r) => r.seq), [4, 5, 6]);
});

test("转发记录覆盖写同一行: 回合字段清回空, 同改动前的 INSERT OR REPLACE", () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  s.bridge(row(1, { state: "forwarded", done: 0 }));
  s.bridgeDone(s.bridgeOf("g1", 1)!, "replied", "", NOW);
  s.bridgeDoing(s.bridgeOf("g1", 1)!, "在想");
  s.bridge(row(1, { state: "failed", reason: "x", mid: "m9", done: NOW }));
  assert.deepEqual({ ...s.bridgeOf("g1", 1) }, { ...row(1, { state: "failed", reason: "x", mid: "m9", done: NOW }), turn: "", live: "" });
});

test("定时表没变不写, 闹钟时间没变不重设", async () => {
  const kv = new Map<string, unknown>();
  let alarm: number | null = null;
  const n = { put: 0, set: 0 };
  const storage = {
    get: async (k: string) => kv.get(k),
    put: async (k: string, v: unknown) => void (n.put++, kv.set(k, structuredClone(v))),
    delete: async (k: string) => void kv.delete(k),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (n.set++, (alarm = t)),
    deleteAlarm: async () => void (alarm = null),
  } as unknown as DurableObjectStorage;
  const t = new Timers(storage);
  await t.set("a", 100);
  await t.set("a", 100);
  assert.deepEqual(n, { put: 1, set: 1 });
  await t.set("b", 200);
  assert.deepEqual(n, { put: 2, set: 1 }, "最早的没变, 闹钟不重设");
  assert.deepEqual(await t.takeDue(50), []);
  assert.deepEqual(n, { put: 2, set: 1 }, "没到期的不写");
  alarm = null; // 闹钟响过就没了
  assert.deepEqual(await t.takeDue(150), ["a"]);
  assert.deepEqual(n, { put: 3, set: 2 });
  assert.equal(alarm, 200);
  await t.clear("b");
  assert.equal(alarm, null);
});

test("盯梢行和存着的一样不写", () => {
  const base = memSql();
  let written = 0;
  const sql = { exec: (q: string, ...b: unknown[]) => { const r = base.exec(q, ...b); written += r.rowsWritten; return r; } } as unknown as SqlStorage;
  const store = new WatchStore<{ id: string; next: number; x: string }>(sql, "w");
  store.put({ id: "a", next: 1, x: "1" });
  written = 0;
  store.put({ id: "a", next: 1, x: "1" });
  assert.equal(written, 0);
  store.put({ id: "a", next: 2, x: "1" });
  assert.equal(written, 1);
  assert.deepEqual(store.list(), [{ id: "a", next: 2, x: "1" }]);
});

test("系统发送者最近出现只记内存从不写库 (#1350), 改名立即写; 读的时候带上内存里的最近出现", () => {
  const sql = memSql();
  let updates = 0;
  const s = new SenderStore({ exec: (q: string, ...b: unknown[]) => (/^\s*update sender/i.test(q) && updates++, sql.exec(q, ...b)) } as unknown as SqlStorage);
  const ev = (name: string) => ({ id: "e", seq: 0, ts: 0, kind: "event", source: { id: "system:x", name }, priority: "happening", data: { title: "t" } }) as never;
  s.see(ev("甲"), NOW, true);
  s.see(ev("甲"), NOW + 1000, true);
  assert.equal(updates, 0);
  s.see(ev("乙"), NOW + 2000, true);
  assert.equal(updates, 1);
  assert.equal(s.get("system:x")?.name, "乙");
  s.see(ev("乙"), NOW + 2000 + 60 * MIN, true);
  assert.equal(updates, 1, "过一小时也不写");
  assert.equal(s.get("system:x")?.last, NOW + 2000 + 60 * MIN);
  assert.equal(s.list()[0]?.last, NOW + 2000 + 60 * MIN);
});

test("云 Agent 发送记录在每天的清理删, 发送与回调不再整表删; 投递表只剩 #1360 前的旧行, 一并清", () => {
  const sql = memSql();
  const hub = new CloudAgentHub({ TOKEN_SECRET: "s" } as unknown as Env, sql, { gateway: "t_gateway", sent: "t_sent", delivery: "t_delivery" }, fetch, "u1");
  const svc = hub.of("u1");
  svc.recordSent("gw", { messageId: "old", text: "旧" }, NOW - 8 * DAY);
  sql.exec("INSERT INTO t_delivery (gateway, delivery, status, at) VALUES ('gw', 'd_old', 'done', ?)", NOW - 8 * DAY);
  svc.recordSent("gw", { messageId: "new", text: "新" }, NOW);
  sql.exec("INSERT INTO t_delivery (gateway, delivery, status, at) VALUES ('gw', 'd_new', 'done', ?)", NOW);
  assert.equal(sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM t_sent").one().n, 2);
  assert.equal(hub.prune(NOW), 2);
  assert.deepEqual(sql.exec<{ message_id: string }>("SELECT message_id FROM t_sent").toArray().map((r) => r.message_id), ["new"]);
  assert.deepEqual(sql.exec<{ delivery: string }>("SELECT delivery FROM t_delivery").toArray().map((r) => r.delivery), ["d_new"]);
});
