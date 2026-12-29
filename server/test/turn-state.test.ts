import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, TURN_LABEL, TURN_OFFLINE_MS, TURN_STATES, TURN_VERIFY_MS, agentWorkParts, agentWorkRail, ctxBridgeState, ctxBridgeTurnOpen, ctxBridgeWork, ctxWorkLabel, turnBusy, turnStateOf, type CtxBridgeRow, type TurnFacts, type TurnView } from "@hx-aioa/protocol";

// #2350: 九态回合状态机, 与安卓 TurnStateTest 读同一份样例
type Case = { name: string; row: CtxBridgeRow; facts: TurnFacts; out: TurnView };
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/turn-state/cases.json", import.meta.url), "utf8")) as { now: number; cases: Case[] };
const N = FX.now;
const MIN = 60_000;
const row = (state: CtxBridgeRow["state"], at: number, done = 0, more: Partial<CtxBridgeRow> = {}): CtxBridgeRow => ({ state, at, done, reason: "", ...more });

test("turnStateOf: 共用样例逐条相同, 九态每态至少 2 例", () => {
  for (const c of FX.cases) assert.deepEqual(turnStateOf(c.row, c.facts, N), c.out, c.name);
  for (const s of TURN_STATES) assert.ok(FX.cases.filter((c) => c.out.state === s).length >= 2, `${s} 至少 2 例`);
  assert.deepEqual(Object.values(TURN_LABEL), ["排队中", "收到", "工作中", "回复中", "已完成", "等人", "疑似掉线", "掉线", "出错"]);
});

test("turnStateOf 边界: 2 分钟核实, 31 分钟掉线, Agent 文字不算", () => {
  assert.equal(TURN_VERIFY_MS, 2 * MIN);
  assert.equal(TURN_OFFLINE_MS, 31 * MIN);
  assert.equal(CTX_BRIDGE_TIMEOUT_MS, TURN_OFFLINE_MS, "状态条截止与掉线同一个常量");
  const f = (beatAgo: number) => turnStateOf(row("forwarded", N - 40 * MIN, N - beatAgo), {}, N);
  assert.equal(f(TURN_VERIFY_MS).verify, undefined);
  assert.equal(f(TURN_VERIFY_MS + 1).verify, true);
  assert.equal(f(TURN_OFFLINE_MS - 1).state, "working");
  assert.equal(f(TURN_OFFLINE_MS).state, "offline");
  const said = turnStateOf(row("replied", N - 7 * MIN, N - MIN, { live: "正在实现" }), {}, N);
  assert.equal(said.state, "done", "截图那例: 写着正在实现但上游回合已结束");
  assert.equal(turnStateOf(row("watching", N - 5 * MIN, N - 10_000, { live: "已完成" }), {}, N).state, "replying", "写着已完成但还在盯梢");
  assert.deepEqual(["queued", "delivered", "working", "replying", "blocked", "stale", "done"].map((s) => turnBusy(s as TurnView["state"])), [true, true, true, true, false, false, false]);
});

test("ctxBridgeWork 与状态行读九态", () => {
  const got = (rows: CtxBridgeRow[], facts: TurnFacts = {}) => ctxBridgeWork(rows, N, facts)?.work;
  assert.equal(got([row("forwarded", N - 1000)])?.turn, "delivered");
  assert.equal(got([row("forwarded", N - MIN, N - 1000)])?.turn, "working");
  assert.equal(got([row("watching", N - MIN, N - 1000)])?.turn, "replying");
  assert.equal(got([row("queued", N - 1000)])?.turn, "queued");
  assert.equal(got([row("forwarded", N - 5 * MIN, N - 3 * MIN)], { probe: { at: N - 1000, ok: false } })?.turn, "stale", "facts 用在最新一回合");
  assert.equal(got([row("forwarded", N - 5 * MIN, N - 3 * MIN)], { ask: N - MIN })?.turn, "blocked");
  assert.equal(got([row("replied", N - 5 * MIN, N - MIN)]), undefined, "已完成不显示");
  assert.deepEqual(got([row("failed", N - 5 * MIN, N - MIN, { reason: "r" })]), { state: "failed", turn: "failed", reason: "r" });
  assert.equal(got([row("forwarded", N - TURN_OFFLINE_MS - 1000)])?.turn, "offline");
  assert.equal(ctxBridgeTurnOpen(row("forwarded", N - TURN_OFFLINE_MS + 1), N), true);
  assert.equal(ctxBridgeTurnOpen(row("forwarded", N - TURN_OFFLINE_MS), N), false);
  const bots = [{ name: "甲", work: { state: "working" as const, turn: "delivered" as const } }, { name: "乙", work: { state: "working" as const, turn: "replying" as const } }, { name: "丙", work: { state: "working" as const, turn: "delivered" as const } }, { name: "丁" }];
  assert.deepEqual(agentWorkParts(bots, N), ["甲, 丙 收到", "乙 回复中", "丁 工作中"], "按状态字并, 没有九态的老数据按 state");
  assert.deepEqual(agentWorkRail([{ id: "a", name: "甲", work: { state: "working", turn: "queued" } }], N).map((r) => r.text), ["甲 排队中"]);
  assert.equal(ctxWorkLabel({ state: "timeout" }), "超时");
});

test("ctxBridgeState 只按 turnStateOf 判回合", () => {
  const g = { joined: N - 60 * MIN };
  assert.equal(ctxBridgeState(g, row("watching", N - 60 * MIN, N - 40 * MIN), N).state, "timeout", "盯梢 31 分钟没新段是掉线, 不再当空闲");
  assert.equal(ctxBridgeState(g, row("replied", N - 5 * MIN, N - MIN, { live: "正在实现" }), N).state, "idle");
  assert.equal(ctxBridgeState(g, row("forwarded", N - 5 * MIN, N - 3 * MIN), N, { probe: { at: N - 1000, ok: false } }).state, "working", "疑似掉线仍算回合开着");
});
