import assert from "node:assert/strict";
import { test } from "node:test";
import { AG_DONE_TTL_MS, AG_OPEN_TTL_MS } from "@hx-aioa/protocol";
import { AgentGuiStore } from "../src/agent-gui-store";
import { KEEP_MS, HubRuns, type RunRow } from "../src/cloud-agent/run-hub";
import { RunStore } from "../src/cloud-agent/run-store";
import { PRUNE_BATCH } from "../src/constants";
import { ShareStore } from "../src/plugins/share-store";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1470: halfHourly 的清理分批限量: 主人看到一轮里一条 DELETE cloud_agent_sent 单次读写 1,061 行; 改成每轮每张表最多 PRUNE_BATCH 行, 剩下的下一轮接着清, 最终清完
const NOW = Date.parse("2026-12-25T08:00:00Z");
const HOUR = 3_600_000;
const BACKLOG = 1061;
const SENT = "t_sent";
const GW = "g1";

const row = (i: number, at: number): RunRow => ({ gateway: GW, messageId: `m${i}`, agentId: "", text: `第 ${i} 条`, at, status: "done" });

/** 一张发送表: n 行 at 由 atOf 给。 */
function sentTable(n: number, atOf: (i: number) => number) {
  const sql = memSql();
  const hub = new HubRuns(sql, SENT, "t_delivery");
  void hub.via({ op: "put", uid: "u1", rows: Array.from({ length: n }, (_, i) => row(i, atOf(i))) });
  const count = () => sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${SENT}`).one().n;
  return { sql, hub, count };
}

/** 一直跑 round 直到某轮一行不删, 返回每轮删的行数 (含最后那个 0)。 */
function rounds(round: () => number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 100; i++) {
    out.push(round());
    if (out.at(-1) === 0) return out;
  }
  throw new Error("清不完");
}

test("上限常量: 每轮每张表最多 100 行", () => {
  assert.equal(PRUNE_BATCH, 100);
});

test("云 Agent 发送表过期清理: 改前一条 DELETE 删 1,061 行; 改后每轮 <= 100 行, 11 轮清完, 7 天内的一条不删", () => {
  const expired = (i: number) => NOW - KEEP_MS - (i + 1) * 60_000;
  // 改前的写法 (原 HubRuns.prune): 一条语句一次删完积压
  const before = sentTable(BACKLOG, expired);
  assert.equal(before.sql.exec(`DELETE FROM ${SENT} WHERE at < ?`, NOW - KEEP_MS).rowsWritten, 1061);

  const x = sentTable(BACKLOG, expired);
  void x.hub.via({ op: "put", uid: "u1", rows: Array.from({ length: 50 }, (_, i) => row(10_000 + i, NOW - i * HOUR)) });
  const w = meterWrites(x.sql);
  const per: number[] = [];
  const got = rounds(() => {
    w.reset();
    const n = x.hub.prune(NOW - KEEP_MS, PRUNE_BATCH);
    per.push(w.total());
    return n;
  });
  assert.deepEqual(got, [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 61, 0]);
  assert.ok(Math.max(...per) <= 100, `单轮写 ${Math.max(...per)} 行`);
  assert.equal(got.reduce((a, n) => a + n, 0), 1061, "过期的全部清完");
  assert.equal(x.count(), 50, "7 天内的 50 行都在");
});

test("云 Agent 存量迁移到 hxoad: 改前一次搬并删 1,061 行; 改后每轮每个账号 <= 100 行, 11 轮搬完, 之后不再碰后端", async () => {
  const recent = (i: number) => NOW - 24 * HOUR + i * 1000;
  const before = sentTable(BACKLOG, recent);
  assert.equal(before.sql.exec(`DELETE FROM ${SENT} WHERE gateway IN (?) AND at >= ?`, GW, NOW - KEEP_MS).rowsWritten, 1061);

  const x = sentTable(BACKLOG, recent);
  const stored = new Map<string, RunRow>();
  let calls = 0;
  const via = async (q: Parameters<HubRuns["via"]>[0]) => {
    calls++;
    if (q.op === "put") for (const r of q.rows) stored.set(r.messageId, r);
    return { by: "hxoad", rows: [] };
  };
  const store = new RunStore("u1", () => via, x.hub, () => [GW]);
  const w = meterWrites(x.sql);
  const per: number[] = [];
  for (let i = 0; i < 11; i++) {
    w.reset();
    await store.settle(GW, NOW);
    per.push(w.by[SENT] ?? 0);
  }
  assert.deepEqual(per, [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 61]);
  assert.equal(x.count(), 0, "Hub 表清空");
  assert.equal(stored.size, 1061, "全部搬到 hxoad");
  const n = calls;
  await store.settle(GW, NOW + 1);
  assert.equal(calls, n, "搬完后不再调后端");
});

test("存量迁移: 这一批没存成就一行不删, 下一轮接着搬", async () => {
  const x = sentTable(150, (i) => NOW - HOUR + i);
  let ok = false;
  const via = async () => ({ by: ok ? "hxoad" : undefined, rows: [] });
  const store = new RunStore("u1", () => via, x.hub, () => [GW]);
  await store.settle(GW, NOW);
  assert.equal(x.count(), 150);
  ok = true;
  await store.settle(GW, NOW);
  assert.equal(x.count(), 50);
  await store.settle(GW, NOW);
  assert.equal(x.count(), 0);
});

test("Agent GUI 审批过期清理: 每轮两类合计 <= 100 行, 多轮清完, 没过期的不删", () => {
  const sql = memSql();
  const ag = new AgentGuiStore(sql);
  const ins = (rid: string, state: string, at: number, doneAt: number | null) => sql.exec(`INSERT INTO agent_gui_req (host, rid, sid, card, state, at, done_at) VALUES ('h', ?, 's', '{}', ?, ?, ?)`, rid, state, at, doneAt);
  for (let i = 0; i < 230; i++) ins(`d${i}`, "done", NOW - AG_DONE_TTL_MS - HOUR, NOW - AG_DONE_TTL_MS - HOUR);
  for (let i = 0; i < 40; i++) ins(`o${i}`, "open", NOW - AG_OPEN_TTL_MS - HOUR, null);
  ins("fresh-done", "done", NOW - HOUR, NOW - HOUR);
  ins("fresh-open", "open", NOW - HOUR, null);
  assert.deepEqual(rounds(() => ag.sweep(NOW)), [100, 100, 70, 0]);
  assert.deepEqual(sql.exec<{ rid: string }>("SELECT rid FROM agent_gui_req ORDER BY rid").toArray().map((r) => r.rid), ["fresh-done", "fresh-open"]);
});

test("共享邀请过期: 每轮 <= 100 条, 多轮清完, 生效中的不删", () => {
  const sql = memSql();
  sql.exec("CREATE TABLE share (plugin TEXT NOT NULL, type TEXT NOT NULL, rid TEXT NOT NULL, owner TEXT NOT NULL, member TEXT NOT NULL, role TEXT NOT NULL, state TEXT NOT NULL, inviter TEXT NOT NULL, at INTEGER NOT NULL, expires INTEGER, PRIMARY KEY (plugin, type, rid, owner, member))");
  sql.exec("CREATE TABLE share_log (at INTEGER NOT NULL, action TEXT NOT NULL, owner TEXT NOT NULL, member TEXT NOT NULL, actor TEXT NOT NULL, body TEXT NOT NULL)");
  const ins = (rid: string, state: string, expires: number | null) => sql.exec("INSERT INTO share VALUES ('p', 't', ?, 'o', 'm', 'viewer', ?, 'o', 1, ?)", rid, state, expires);
  for (let i = 0; i < 250; i++) ins(`x${i}`, "pending", NOW - HOUR);
  ins("live", "active", null);
  const shares = new ShareStore(sql);
  const expired = (s: { state: string; expires?: number }) => s.state === "pending" && (s.expires ?? 0) <= NOW;
  assert.deepEqual(rounds(() => shares.removeWhere(expired, PRUNE_BATCH).length), [100, 100, 50, 0]);
  assert.deepEqual(shares.list(NOW).map((s) => s.rid), ["live"]);
});
