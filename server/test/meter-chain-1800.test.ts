import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour } from "@hx-aioa/protocol";
import { ChainTally, chainOf } from "../src/sql-meter-chain";

// #1800: 每个入口按 "区间 + 10 秒尾巴" 计费, 密集事件把空档链成整段; 边际可省 = 只被这一类覆盖的时间
const T = 100 * 3_600_000;
const sp = (entry: string, a: number, b: number) => ({ entry, t0: T + a, t1: T + b });

test("模型账单是区间加尾巴的并集, 空档按 2/10/30 秒分桶", () => {
  const c = chainOf([sp("a", 0, 1_000), sp("b", 3_000, 3_500), sp("a", 50_000, 50_100)]);
  // [0, 13.5s) 连成一段, [50s, 60.1s) 一段
  assert.equal(c.modelMs, 13_500 + 10_100);
  assert.deepEqual(c.gaps, [0, 1, 0, 1]);
});

test("边际可省只算独占的覆盖: 被别的入口链住的那段不算", () => {
  const c = chainOf([sp("push", 0, 100), sp("send", 4_000, 4_100), sp("push", 30_000, 30_100)]);
  // push 独占 [0, 4s) 与 [30s, 40.1s); send 独占 [10.1s, 14.1s)
  assert.equal(c.solo.get("push"), 4_000 + 10_100);
  assert.equal(c.solo.get("send"), 4_000);
  assert.equal(c.modelMs, 14_100 + 10_100);
});

test("并进小时桶按差额累加, 重算不重复计; 过了整点的小时算完就清", () => {
  const k = new ChainTally();
  const hours: Record<string, CfSqlHour> = {};
  k.add("a", T, T + 1_000);
  k.into(hours, T + 1_000);
  assert.equal(hours[T]!.chainMs, 11_000);
  k.add("a", T + 5_000, T + 6_000);
  k.into(hours, T + 2_000); // 一分钟内不重算
  assert.equal(hours[T]!.chainMs, 11_000);
  k.into(hours, T + 3_600_000 + 1);
  assert.equal(hours[T]!.chainMs, 16_000);
  assert.equal(hours[T]!.solo!.a, 16_000);
  assert.deepEqual(hours[T]!.gaps, [0, 1, 0, 0]);
  k.into(hours, T + 3_600_000 + 120_000);
  assert.equal(hours[T]!.chainMs, 16_000);
});

// #23241: 成批可省, 入口按来源归批后再算独占; 两个 hxoad 入口互相链住, 单类独占都小, 整批独占才看得出
test("成批可省: 同批入口合起来算独占, 不同批照旧分开", async () => {
  const { batchOf, batchSoloOf } = await import("../src/sql-meter-chain");
  assert.equal(batchOf("POST /api/v1/hxoa/:id/push · 接口 hxoad"), "hxoad");
  assert.equal(batchOf("GET /api/v1/ctx/stream · 接口 Go-http-client · relay · 9e62a7b8"), "hxoad");
  assert.equal(batchOf("POST /api/v1/cloud-agent/hook/6da3323d · 接口 node · 首条"), "hook-node");
  assert.equal(batchOf("POST /api/v1/ctx/send · cli"), "cli");
  assert.equal(batchOf("alarm cloud-agent:bridge"), "alarm");
  assert.equal(batchOf("rpc mailIn"), "rpc");
  assert.equal(batchOf("ws ack"), "ws");
  assert.equal(batchOf("DELETE /api/v1/chats/{channel} · 安卓"), "app");
  assert.equal(batchOf("init"), "other");
  const spans = [sp("POST /api/v1/hxoa/:id/push · 接口 hxoad", 0, 100), sp("POST /api/v1/cloud-agent/hook/x · 接口 hxoad", 2_000, 2_100), sp("POST /api/v1/ctx/send · cli", 40_000, 40_100)];
  const single = chainOf(spans).solo;
  assert.equal(single.get("POST /api/v1/hxoa/:id/push · 接口 hxoad"), 2_000);
  const b = batchSoloOf(spans);
  assert.equal(b.get("hxoad"), 12_100);
  assert.equal(b.get("cli"), 10_100);
});

test("成批可省并进小时桶", () => {
  const k = new ChainTally();
  const hours: Record<string, CfSqlHour> = {};
  k.add("POST /api/v1/hxoa/:id/push · 接口 hxoad", T, T + 100);
  k.add("rpc sync", T + 30_000, T + 30_100);
  k.into(hours, T + 3_600_000 + 1);
  assert.deepEqual(hours[T]!.batch, { hxoad: 10_100, rpc: 10_100 });
});

// #23241 下一刀: 叠着醒的组合, 移出一组能省 = 键里的批全在这组里的段之和
test("叠着醒的组合: 每段恰好由哪几批撑着, 合计等于模型醒时, 并进小时桶", async () => {
  const { batchSetsOf } = await import("../src/sql-meter-chain");
  const spans = [sp("POST /api/v1/ctx/send · cli", 0, 5_000), sp("POST /api/v1/hxoa/:id/push · 接口 hxoad", 3_000, 4_000), sp("rpc sync", 30_000, 30_000)];
  const sets = batchSetsOf(spans);
  assert.deepEqual(Object.fromEntries(sets), { cli: 4_000, "cli+hxoad": 11_000, rpc: 10_000 });
  assert.equal([...sets.values()].reduce((a, b) => a + b, 0), chainOf(spans).modelMs);
  const k = new ChainTally();
  const hours: Record<string, CfSqlHour> = {};
  k.add("POST /api/v1/ctx/send · cli", T, T + 100);
  k.add("POST /api/v1/hxoa/:id/push · 接口 hxoad", T + 50, T + 100);
  k.into(hours, T + 3_600_000 + 1);
  assert.deepEqual(hours[T]!.batchSets, { cli: 50, "cli+hxoad": 10_050 });
});
