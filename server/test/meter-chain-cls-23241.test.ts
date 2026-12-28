import assert from "node:assert/strict";
import { test } from "node:test";
import { cfChainClassOf, type CfSqlHour } from "@hx-aioa/protocol";
import { ChainTally, chainOf } from "../src/sql-meter-chain";

// #23241 成批移出账: 四类各自合起来的独撑, 与去掉四类后剩下入口的模型醒时
const T = 100 * 3_600_000;
const sp = (entry: string, a: number, b: number) => ({ entry, t0: T + a, t1: T + b });
const STREAM = "GET /api/v1/ctx/stream · 接口 Go-http-client · relay · 9e62a7b8";
const HOOK_A = "POST /api/v1/cloud-agent/hook/6da3323d · 接口 node · 运行";
const HOOK_B = "POST /api/v1/cloud-agent/hook/6da3323d · 接口 hxoad";
const PUSH = "POST /api/v1/hxoa/:id/push · 接口 hxoad · 回落 push_event · 9e62a7b8";

test("入口归类: 四类认得出, 带实例前缀也认, 别的不归类", () => {
  assert.equal(cfChainClassOf(STREAM), "ctx/stream 长连");
  assert.equal(cfChainClassOf("ws close 1006 · relay · ea377dff"), "ctx/stream 长连");
  assert.equal(cfChainClassOf("ws close 1005 · ctx流"), "ctx/stream 长连");
  assert.equal(cfChainClassOf("ws close 1000 · 代等"), undefined);
  assert.equal(cfChainClassOf(HOOK_A), "hook 回调");
  assert.equal(cfChainClassOf(PUSH), "hxoad 推送");
  assert.equal(cfChainClassOf("[HxoaWatcher] rpc sync"), "rpc sync");
  assert.equal(cfChainClassOf("rpc mailBatch"), undefined);
  assert.equal(cfChainClassOf("GET /api/v1/ctx/listen · cli · 回落 backoff"), undefined);
});

test("同一类的两个入口互相链住时, 按入口各自不独撑, 按类合起来独撑", () => {
  // hook 两个子入口交替, 中间没有别的入口: 逐入口独撑只有头尾, 按类是整段
  const c = chainOf([sp(HOOK_A, 0, 100), sp(HOOK_B, 5_000, 5_100), sp(HOOK_A, 9_000, 9_100), sp("GET /api/v1/ctx/me · cli", 40_000, 40_100)]);
  assert.equal(c.modelMs, 19_100 + 10_100);
  assert.equal(c.solo.get(HOOK_A), 5_000 + (19_100 - 15_100));
  assert.equal(c.soloCls.get("hook 回调"), 19_100);
  // 去掉四类: 只剩 ctx/me 一段
  assert.equal(c.restMs, 10_100);
  assert.equal(c.modelMs - c.restMs, c.soloCls.get("hook 回调"));
});

test("两类重叠的那段不算任何一类独撑, 但算进四类合计 (chain − rest)", () => {
  const c = chainOf([sp(STREAM, 0, 100), sp(PUSH, 3_000, 3_100)]);
  assert.equal(c.soloCls.get("ctx/stream 长连"), 3_000);
  assert.equal(c.soloCls.get("hxoad 推送"), 13_100 - 10_100);
  assert.equal(c.restMs, 0);
  assert.equal(c.modelMs - c.restMs, 13_100);
});

test("并进小时桶按差额累加, 跨整点算完不重复", () => {
  const k = new ChainTally();
  const hours: Record<string, CfSqlHour> = {};
  k.add(HOOK_A, T, T + 1_000);
  k.into(hours, T + 1_000);
  assert.equal(hours[T]!.soloCls!["hook 回调"], 11_000);
  assert.equal(hours[T]!.restMs, 0);
  k.add("GET /api/v1/ctx/me · cli", T + 30_000, T + 31_000);
  k.into(hours, T + 3_600_000 + 1);
  assert.equal(hours[T]!.soloCls!["hook 回调"], 11_000);
  assert.equal(hours[T]!.restMs, 11_000);
  assert.equal(hours[T]!.chainMs, 22_000);
});
