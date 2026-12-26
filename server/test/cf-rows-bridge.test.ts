import assert from "node:assert/strict";
import { test } from "node:test";
import { CloudAgentHub } from "../src/cloud-agent/plugin";
import type { Env } from "../src/env";
import { memSql } from "./sql";

const DAY = 86_400_000;
const MIN = 60_000;
const NOW = 1_800_000_000_000;

// 每条读发送表的语句的查询计划 (#1043): 唤醒 (插件 boot 的 resume) 与每分钟的跟进都要读它
function planned(sql: SqlStorage) {
  const plans: string[][] = [];
  const wrapped = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*select/i.test(q) && /\bt_sent\b/.test(q)) plans.push(sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail));
      return sql.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  return { sql: wrapped, plans };
}

// 一周的发送历史 (两个开着提醒的接入, 一个没开), 加上半小时内刚发的; 落下后换一个实例 (DO 回收, 内存是空的) 才是从 Hub 表读
async function seeded() {
  const raw = memSql();
  const { sql, plans } = planned(raw);
  const hub = new CloudAgentHub({ TOKEN_SECRET: "s" } as unknown as Env, sql, { gateway: "t_gateway", sent: "t_sent", delivery: "t_delivery" }, fetch, "u1");
  const svc = hub.of("u1");
  for (const [id, notify] of [["gw1", 1], ["gw2", 1], ["gw3", 0]] as const) raw.exec("INSERT INTO t_gateway (id, name, base, token, at, u, notify) VALUES (?, ?, 'https://x', 't', 0, 'u1', ?)", id, id, notify);
  for (let i = 0; i < 600; i++) svc.recordSent(`gw${(i % 3) + 1}`, { messageId: `old${i}`, text: "旧" }, NOW - 7 * DAY + i * 15 * MIN);
  svc.recordSent("gw1", { messageId: "new1", text: "新" }, NOW - 5 * MIN);
  svc.recordSent("gw2", { messageId: "new2", text: "新" }, NOW - 20 * MIN);
  svc.recordSent("gw3", { messageId: "new3", text: "没开提醒" }, NOW - MIN);
  await svc.store.flush();
  const fresh = new CloudAgentHub({ TOKEN_SECRET: "s" } as unknown as Env, sql, { gateway: "t_gateway", sent: "t_sent", delivery: "t_delivery" }, fetch, "u1");
  plans.length = 0;
  return { raw, hub: fresh, svc: fresh.of("u1"), plans };
}

const scans = (plans: string[][]) => plans.flat().filter((d) => /^SCAN (s|t_sent)\b/.test(d));

test("在跟的发送按时间索引取 (#1416), 不整表扫一周的发送, 也不逐个接入探; 结果同改动前", async () => {
  const { raw, hub, plans } = await seeded();
  const following = await (hub as unknown as { following(now: number): Promise<Map<string, { messageId: string }[]>> }).following(NOW);
  assert.deepEqual([...(following.get("u1") ?? [])].map((r) => r.messageId).sort(), ["new1", "new2"]);
  // 改动前的写法作对照
  const old = raw.exec<{ message_id: string }>("SELECT s.message_id FROM t_sent s JOIN t_gateway g ON g.id = s.gateway WHERE s.at >= ? AND g.notify = 1", NOW - 31 * MIN).toArray().map((r) => r.message_id).sort();
  assert.deepEqual(old, ["new1", "new2"]);
  assert.ok(plans.length > 0);
  assert.deepEqual(scans(plans), [], JSON.stringify(plans));
  assert.ok(plans.flat().some((d) => /USING INDEX t_sent_at \(at>\?\)/.test(d)), JSON.stringify(plans));
});

test("最近 24 小时的发送列表按索引取, 新的在前", async () => {
  const { svc, plans } = await seeded();
  const runs = await svc.runs("gw1", NOW);
  assert.equal(runs[0]?.messageId, "new1");
  assert.ok(runs.length <= 50);
  assert.ok(runs.every((r) => r.at >= NOW - DAY));
  assert.deepEqual(scans(plans), [], JSON.stringify(plans));
});

test("索引建在已有的发送表上, 再次唤醒不重复建", () => {
  const raw = memSql();
  const mk = () => new CloudAgentHub({ TOKEN_SECRET: "s" } as unknown as Env, raw, { gateway: "t_gateway", sent: "t_sent", delivery: "t_delivery" }, fetch, "u1").of("u1");
  mk();
  mk();
  assert.equal(raw.exec<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 't_sent_gat'").one().n, 1);
});

// 桥接按令牌的查询 (#1043 片6): 一把令牌一周几百行历史, 判坑位, 排队, 回调落定, 盯梢只碰开着的几行
test("按令牌的桥接查询走开着的部分索引, 结果同改动前", async () => {
  const { CtxStore } = await import("../src/ctx/store");
  const raw = memSql();
  const s = new CtxStore(raw);
  const b = (seq: number, x: Record<string, unknown>) => ({ gid: "g1", seq, room: "r1", gateway: "gw", mid: `m${seq}`, state: "replied" as const, reason: "", at: NOW - DAY, done: NOW - DAY + MIN, ...x });
  for (let i = 0; i < 400; i++) s.bridge(b(i, { at: NOW - 6 * DAY + i * 20 * MIN, done: NOW - 6 * DAY + i * 20 * MIN + 1000, state: i % 5 ? "replied" : "failed" }));
  s.bridge(b(1000, { state: "forwarded", at: NOW - 5 * MIN, done: 0 }));
  s.bridge(b(1001, { state: "forwarded", at: NOW - 4 * MIN, done: 0, room: "r2" }));
  s.bridge(b(1002, { state: "queued", at: NOW - 3 * MIN, done: 0, room: "r3" }));
  s.bridge(b(1003, { state: "watching", at: NOW - 20 * MIN, done: NOW - 2 * MIN, turn: "t1" }));
  raw.exec("UPDATE ctx_bridge SET turn = 't1' WHERE seq = 1003");
  const since = NOW - 31 * MIN;
  const old = {
    busy: raw.exec<{ room: string }>("SELECT DISTINCT room FROM ctx_bridge WHERE gid = ? AND state = 'forwarded' AND max(at, done) > ?", "g1", since).toArray().map((r) => r.room).sort(),
    queued: raw.exec<{ seq: number }>("SELECT seq FROM ctx_bridge WHERE gid = ? AND state = 'queued' ORDER BY at, seq", "g1").toArray().map((r) => r.seq),
    first: raw.exec<{ seq: number }>("SELECT seq FROM ctx_bridge WHERE gid = ? AND gateway = ? AND room = ? AND state = 'forwarded' AND at <= ? AND mid != '' ORDER BY at, seq LIMIT 1", "g1", "gw", "r1", NOW).toArray().map((r) => r.seq),
  };
  assert.deepEqual(s.busyRooms("g1", NOW).sort(), old.busy);
  assert.deepEqual(s.queued("g1").map((r) => r.seq), old.queued);
  assert.deepEqual([s.bridgeFirst(b(1000, { state: "forwarded", at: NOW, done: 0 })).seq], old.first);
  assert.deepEqual((await s.activeRooms("g1", NOW, () => 0)).sort(), ["r1", "r2"]);
  const plans: string[] = [];
  for (const q of [
    "SELECT DISTINCT room FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE gid = 'g1' AND state IN ('forwarded', 'watching', 'queued') AND state = 'forwarded'",
    "UPDATE ctx_bridge INDEXED BY ctx_bridge_gopen SET done = 1 WHERE gid = 'g1' AND state IN ('forwarded', 'watching', 'queued') AND state = 'watching' AND turn = 't1'",
  ]) plans.push(...raw.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`).toArray().map((r) => r.detail));
  assert.ok(plans.every((d) => !/^SCAN ctx_bridge\b/.test(d)), JSON.stringify(plans));
  s.bridgeDone(b(1000, { state: "forwarded", at: NOW, done: 0 }), "watching", "", NOW);
  assert.equal(s.bridgeOf("g1", 1000)?.state, "watching");
  assert.equal(s.bridgeOf("g1", 1001)?.state, "forwarded", "别的群不动");
  s.bridgeEnd({ ...b(1003, {}), turn: "t1" }, NOW);
  assert.equal(s.bridgeOf("g1", 1003)?.state, "replied");
});
