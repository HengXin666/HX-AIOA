import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBindingEvent, ledgerRoomOf, parseHxoaPushBody, type Binding, type BindingEvent, type BindingLedger, type HxoaDispatchState } from "@hx-aioa/protocol";
import { dispatchSeq, reviewDue } from "../src/hxoa/push-dispatch";
import type { Core } from "../src/core";
import { TOPIC_ROUTES } from "../src/topic/api";
import { T0, setup } from "./hxoa-push-harness";

// #2622 hxoa 派活上报 (docs/api/ledger-report.md): hxoad 经外推接口报每条派活, 盘面一条一行, 按 (接入, id) 幂等, 状态以 at 为准; 推送回应带没说过的打回
const ID = "bc3a4cff-c5c5-4d1e-9d4f-000000000006";
const TEXT = "连上我的本地工作区之后再做: 全局盘面";
const rep = (at: number, state: string, more: Record<string, unknown> = {}) => ({ type: "dispatch", at, server: "hxoad-local", id: ID, state, ...more });
const KEY = { room: "ledger:u", seq: 2 ** 52 + 1 };
const ev = (state: HxoaDispatchState, at: number, more: Record<string, unknown> = {}): BindingEvent => ({ kind: "dispatch-report", conn: "c1", id: ID, name: "Heng_Xin", state, at, ...more }) as BindingEvent;

test("协议: dispatch 的 at 是 unix 毫秒; 坏字段给中文原因 (指明字段); pr / merged 必带 pr; 可省字段空串当没带", () => {
  const ok = parseHxoaPushBody(rep(T0, "progress", { text: TEXT, step: { done: 3, total: 6, title: "服务端" }, agent: "cloud-V2", title: "" }));
  assert.ok(typeof ok !== "string");
  const m = ok.msgs[0]!;
  assert.ok(m.type === "dispatch");
  assert.deepEqual([m.at, m.state, m.step, m.agent, m.title], [T0, "progress", { done: 3, total: 6, title: "服务端" }, "cloud-V2", undefined]);
  assert.match(String(parseHxoaPushBody(rep(T0, "doing"))), /^state: 只能是/);
  assert.match(String(parseHxoaPushBody({ ...rep(T0, "sent"), at: new Date(T0).toISOString() })), /^at:/);
  assert.match(String(parseHxoaPushBody(rep(T0, "pr"))), /^pr: /);
  assert.match(String(parseHxoaPushBody(rep(T0, "progress", { step: { done: 7, total: 6 } }))), /^step: /);
  assert.match(String(parseHxoaPushBody(rep(T0, "sent", { text: "x".repeat(2001) }))), /^text: /);
  assert.match(String(parseHxoaPushBody(rep(T0, "stalled", { note: "y".repeat(201) }))), /^note: /);
  assert.match(String(parseHxoaPushBody(rep(T0, "sent", { repo: "not a repo" }))), /^repo: /);
  assert.match(String(parseHxoaPushBody({ type: "batch", msgs: [rep(T0, "sent"), rep(T0, "nope")] })), /^msgs\[1\]\.state/);
});

test("reducer: 状态推进六格按表, 可能卡住与已重接不动阶段; 旧 at 丢掉; 同内容重放同一对象; 带 repo 的 PR 记证据", () => {
  let b = applyBindingEvent(undefined, KEY, ev("sent", 1, { text: TEXT, title: "W6 全局盘面", agent: "cloud-V2", issue: 2622 }));
  assert.deepEqual([b.stage, b.said, b.agents, b.issues, b.dispatch], ["dispatched", { text: TEXT, name: "Heng_Xin", ts: 1, title: "W6 全局盘面" }, ["cloud-V2"], [2622], { conn: "c1", id: ID, state: "sent", at: 1 }]);
  b = applyBindingEvent(b, KEY, ev("connected", 2));
  assert.equal(b.stage, "dispatched");
  b = applyBindingEvent(b, KEY, ev("progress", 3, { step: { done: 3, total: 6, title: "服务端" } }));
  assert.deepEqual([b.stage, b.dispatch?.state, b.dispatch?.step], ["started", "progress", { done: 3, total: 6, title: "服务端" }]);
  assert.equal(applyBindingEvent(b, KEY, ev("progress", 3, { step: { done: 3, total: 6, title: "服务端" } })), b, "重放不改");
  assert.equal(applyBindingEvent(b, KEY, ev("sent", 2)), b, "比已记的旧就丢");
  const stalled = applyBindingEvent(b, KEY, ev("stalled", 4, { note: "10 分钟没动" }));
  assert.deepEqual([stalled.stage, stalled.dispatch?.state, stalled.dispatch?.note], ["started", "stalled", "10 分钟没动"]);
  const again = applyBindingEvent(stalled, KEY, ev("reconnected", 5, { agent: "cloud-pxy" }));
  assert.deepEqual([again.stage, again.agents], ["started", ["cloud-V2", "cloud-pxy"]]);
  const pr = applyBindingEvent(again, KEY, ev("pr", 6, { pr: 2630, repo: "HengXin666/HX-AIOA" }));
  assert.deepEqual([pr.stage, pr.prs], ["pr", [2630]]);
  assert.ok(pr.evidence.some((e) => e.kind === "pr" && e.ref === "https://github.com/HengXin666/HX-AIOA/pull/2630"));
  const merged = applyBindingEvent(pr, KEY, ev("merged", 7, { pr: 2630 }));
  assert.deepEqual([merged.stage, merged.mergedPrs], ["merged", [2630]]);
  const late = applyBindingEvent(merged, KEY, ev("replied", 8));
  assert.equal(late.stage, "merged", "阶段只前进");
});

test("reducer: 归档手动与自动; 取消归档后重放不再自动归; 通过但没合入不自动归", () => {
  const key = { room: "100008", seq: 9 };
  let b: Binding = applyBindingEvent(undefined, key, { kind: "dispatch", agent: "Mmai", issue: 2249, at: 1 });
  b = applyBindingEvent(b, key, { kind: "pr", action: "merged", pr: 2251, url: "https://github.com/o/r/pull/2251", at: 2 });
  assert.equal(b.archived, undefined);
  const pass = { kind: "review", verdict: "pass", by: "u", at: 3 } as const;
  const done = applyBindingEvent(b, key, pass);
  assert.deepEqual(done.archived, { at: 3, auto: true }, "合入 + 通过自动归档");
  let first: Binding = applyBindingEvent(undefined, key, { kind: "dispatch", agent: "Mmai", issue: 2249, at: 1 });
  first = applyBindingEvent(first, key, pass);
  assert.equal(first.archived, undefined, "通过但没合入不归");
  const other = applyBindingEvent(first, key, { kind: "pr", action: "merged", pr: 2251, url: "https://github.com/o/r/pull/2251", at: 4 });
  assert.deepEqual(other.archived, { at: 4, auto: true }, "先通过后合入也归");
  const un = applyBindingEvent(done, key, { kind: "archive", archived: false, at: 5 });
  assert.equal(un.archived, undefined);
  assert.equal(applyBindingEvent(un, key, pass), un, "重放通过不改行");
  assert.equal(applyBindingEvent(un, key, { kind: "pr", action: "merged", pr: 2251, url: "https://github.com/o/r/pull/2251", at: 6 }), un, "重放合入不再归档");
  const manual = applyBindingEvent(first, key, { kind: "archive", archived: true, at: 7 });
  assert.deepEqual(manual.archived, { at: 7, auto: false });
  assert.equal(applyBindingEvent(manual, key, { kind: "archive", archived: true, at: 8 }), manual, "重复归档不改");
});

test("推送: dispatch 给接入主人建一行; 重发回 replay 不写; 旧 at 丢; 第一次不带原文 400 整体不生效; 坏字段 400", async () => {
  const t = await setup();
  const room = ledgerRoomOf("u_pa");
  const seq = dispatchSeq(t.conn, ID);
  assert.ok(seq >= 2 ** 52 && seq < 2 ** 52 + 2 ** 51);
  assert.equal(dispatchSeq(t.conn, ID), seq, "同一个键同一格");
  const first = rep(T0, "sent", { text: TEXT, agent: "cloud-V2", issue: 2622, repo: "HengXin666/HX-AIOA" });
  const bad = await t.send({ type: "batch", msgs: [rep(T0, "sent", { id: "other" }), first] }, T0, { event: "batch" });
  assert.equal(bad.status, 400);
  assert.match(String(bad.body.error), /text/);
  assert.equal(t.chats.bindings.get(room, seq), undefined, "整体不生效");
  assert.equal((await t.send(rep(T0, "nope"), T0)).status, 400);
  assert.deepEqual((await t.send(first, T0)).body, { ok: true });
  const b = t.chats.bindings.get(room, seq)!;
  assert.deepEqual([b.said?.text, b.agents, b.issues, b.dispatch?.state, b.stage], [TEXT, ["cloud-V2"], [2622], "sent", "dispatched"]);
  assert.deepEqual((await t.send(first, T0 + 1)).body, { ok: true, ignored: "replay" });
  assert.deepEqual((await t.send(rep(T0 + 5, "progress", { step: { done: 3, total: 6, title: "服务端" } }), T0 + 5)).body, { ok: true });
  assert.deepEqual((await t.send(rep(T0 + 2, "connected"), T0 + 6)).body, { ok: true, ignored: "replay" }, "比已记的旧");
  assert.equal(t.chats.bindings.get(room, seq)!.dispatch?.state, "progress");
  assert.deepEqual((await t.send(rep(T0 + 7, "stalled", { note: "卡在写入" }), T0 + 7)).body, { ok: true });
  assert.equal(t.chats.bindings.get(room, seq)!.stage, "started", "卡住不动阶段");
  assert.deepEqual((await t.send(rep(T0 + 8, "pr", { pr: 2630, repo: "HengXin666/HX-AIOA" }), T0 + 8)).body, { ok: true });
  const pr = t.chats.bindings.get(room, seq)!;
  assert.equal(pr.stage, "pr");
  assert.ok(pr.evidence.some((e) => e.ref === "https://github.com/HengXin666/HX-AIOA/pull/2630"));
  const list = (await t.req("u_pa", "GET", "/bindings", undefined, TOPIC_ROUTES)).body as unknown as BindingLedger;
  assert.equal(list.rows.find((r) => r.seq === seq)?.dispatch?.state, "pr");
  assert.equal(list.rows.find((r) => r.seq === seq)?.roomTitle, "hxoa 上报");
});

test("推送回应: 打回只说一次 (带 id 与那句话); 标记记在推送登记行, 换实例照样补说; 没有时不带 reviews", async () => {
  const t = await setup();
  const room = ledgerRoomOf("u_pa");
  const seq = dispatchSeq(t.conn, ID);
  await t.send(rep(T0, "replied", { text: TEXT }), T0);
  assert.equal((await t.send(rep(T0 + 1, "replied", { text: TEXT }), T0 + 1)).body.reviews, undefined);
  t.chats.bindings.apply(room, seq, { kind: "review", verdict: "reject", note: "没截图", by: "u_pa", at: T0 + 2 });
  reviewDue(t.core as Core, t.conn);
  const told = await t.send(rep(T0 + 1, "replied"), T0 + 3);
  assert.deepEqual(told.body, { ok: true, ignored: "replay", reviews: [{ id: ID, verdict: "reject", note: "没截图", at: T0 + 2 }] });
  assert.equal(t.chats.bindings.get(room, seq)!.dispatch?.toldAt, T0 + 2);
  assert.equal((await t.send(rep(T0 + 1, "replied"), T0 + 4)).body.reviews, undefined, "说过不再说");
  t.chats.bindings.apply(room, seq, { kind: "review", verdict: "reject", note: "还是没有", by: "u_pa", at: T0 + 5 });
  reviewDue(t.core as Core, t.conn);
  assert.deepEqual((await t.send(rep(T0 + 6, "progress"), T0 + 6)).body.reviews, [{ id: ID, verdict: "reject", note: "还是没有", at: T0 + 5 }], "再打回再说一次, 同一条推送里的进展清掉打回之前先取");
  assert.equal(t.chats.bindings.get(room, seq)!.review, undefined, "打回之后的进展回到待验收");
});
