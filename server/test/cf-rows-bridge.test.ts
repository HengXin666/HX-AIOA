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

// 一周的发送历史 (两个开着提醒的接入, 一个没开), 加上半小时内刚发的
function seeded() {
  const raw = memSql();
  const { sql, plans } = planned(raw);
  const hub = new CloudAgentHub({ TOKEN_SECRET: "s" } as unknown as Env, sql, { gateway: "t_gateway", sent: "t_sent", delivery: "t_delivery" }, fetch, "u1");
  const svc = hub.of("u1");
  for (const [id, notify] of [["gw1", 1], ["gw2", 1], ["gw3", 0]] as const) raw.exec("INSERT INTO t_gateway (id, name, base, token, at, u, notify) VALUES (?, ?, 'https://x', 't', 0, 'u1', ?)", id, id, notify);
  for (let i = 0; i < 600; i++) svc.recordSent(`gw${(i % 3) + 1}`, { messageId: `old${i}`, text: "旧" }, NOW - 7 * DAY + i * 15 * MIN);
  svc.recordSent("gw1", { messageId: "new1", text: "新" }, NOW - 5 * MIN);
  svc.recordSent("gw2", { messageId: "new2", text: "新" }, NOW - 20 * MIN);
  svc.recordSent("gw3", { messageId: "new3", text: "没开提醒" }, NOW - MIN);
  plans.length = 0;
  return { raw, hub, svc, plans };
}

const scans = (plans: string[][]) => plans.flat().filter((d) => /^SCAN (s|t_sent)\b/.test(d));

test("在跟的发送按 (接入, 时间) 索引取, 不整表扫一周的发送; 结果同改动前", () => {
  const { raw, hub, plans } = seeded();
  const following = (hub as unknown as { following(now: number): Map<string, { message_id: string }[]> }).following(NOW);
  assert.deepEqual([...(following.get("u1") ?? [])].map((r) => r.message_id).sort(), ["new1", "new2"]);
  // 改动前的写法作对照
  const old = raw.exec<{ message_id: string }>("SELECT s.message_id FROM t_sent s JOIN t_gateway g ON g.id = s.gateway WHERE s.at >= ? AND g.notify = 1", NOW - 31 * MIN).toArray().map((r) => r.message_id).sort();
  assert.deepEqual(old, ["new1", "new2"]);
  assert.ok(plans.length > 0);
  assert.deepEqual(scans(plans), [], JSON.stringify(plans));
  assert.ok(plans.flat().some((d) => /USING INDEX t_sent_gat \(gateway=\? AND at>\?\)/.test(d)), JSON.stringify(plans));
});

test("最近 24 小时的发送列表按索引取, 新的在前", () => {
  const { svc, plans } = seeded();
  const runs = svc.runs("gw1", NOW);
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
