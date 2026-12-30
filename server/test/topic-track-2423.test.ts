import assert from "node:assert/strict";
import { test } from "node:test";
import { leaseCheck, ownerRenew, parseTopicPatch, progressMarkCore, renderTopicCard, stateTransitionCore, topicChain, topicWaitCore, type Topic, type TopicAcceptance } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #2423 (LoLi-PR L2): 议题卡结构化字段; 进已结要验收全过且只有验收路径能写, 验收结果 Agent 写不了, 真进展才盖 lastProgressAt, 等主人只读 state
const accept = (id: string, passes: TopicAcceptance["passes"]): TopicAcceptance => ({ id, text: `验收${id}`, passes });
const THREE = [accept("a", "yes"), accept("b", "unknown"), accept("c", "no")];
const NOW = 1_800_000_000_000;

test("改卡校验: 结构化字段给了才校验, 错的拒收, 数组按键去重, owner / budget 给 null 清掉", () => {
  const ok = parseTopicPatch({ state: "wait_owner", acceptance: [accept("a", "yes"), accept("a", "no")], owner: null, budget: { turns: 3 } });
  assert.deepEqual(ok, { ok: true, value: { state: "wait_owner", owner: null, budget: { turns: 3 }, acceptance: [accept("a", "no")] } });
  assert.equal(parseTopicPatch({ state: "waiting" }).ok, false);
  assert.equal(parseTopicPatch({ acceptance: [{ id: "a", text: "x", passes: "maybe" }] }).ok, false);
  assert.equal(parseTopicPatch({ delivery: [{ kind: "pr", ref: "#1", state: "open", at: 1, url: "javascript:x" }] }).ok, false);
  assert.equal(parseTopicPatch({ source: [{ room: G, seq: 0, quote: "x", by: "u" }] }).ok, false);
  assert.equal(parseTopicPatch({ owner: { id: "ctx:a", name: "甲" } }).ok, false, "租约必填 (0 是没设)");
  assert.deepEqual(parseTopicPatch({ heartbeat: true }), { ok: true, value: { heartbeat: true } });
});

test("状态闸 core: 3 条验收 1 条通过不能进已结, 提示 验收 1/3 通过; 全过后 Agent 仍不行, 验收路径可以", () => {
  assert.deepEqual(stateTransitionCore({ to: "closed", writer: "owner", acceptance: THREE }), { allow: false, why: "验收 1/3 通过, 全部通过才能进已结" });
  const all = THREE.map((a) => ({ ...a, passes: "yes" as const }));
  assert.equal(stateTransitionCore({ to: "closed", writer: "agent", acceptance: all }).allow, false);
  assert.equal(stateTransitionCore({ to: "closed", writer: "ci", acceptance: all }).allow, true);
  assert.equal(stateTransitionCore({ to: "wait_owner", writer: "agent", acceptance: THREE }).allow, true, "别的状态谁都能改");
});

test("真进展: 只有 delivery, 验收结果, state 变了才算; 只改文字或补证据不算", () => {
  const base = { state: "doing" as const, acceptance: [accept("a", "unknown")] };
  assert.equal(progressMarkCore(base, { ...base }), false);
  assert.equal(progressMarkCore(base, { ...base, acceptance: [{ ...accept("a", "unknown"), evidence: "跑了测试" }] }), false);
  assert.equal(progressMarkCore(base, { ...base, acceptance: [accept("a", "yes")] }), true);
  assert.equal(progressMarkCore(base, { ...base, state: "verify" }), true);
  assert.equal(progressMarkCore(base, { ...base, delivery: [{ kind: "pr", ref: "#9", state: "open", at: 1 }] }), true);
});

test("租约 (影子): 到期给交回 parent 的事件, 没设租约不过期; 续租按原时长往后推", () => {
  const o = { id: "ctx:a", name: "甲", lease: NOW + 10, at: NOW - 50, parent: "ctx:boss" };
  assert.deepEqual(leaseCheck(o, NOW), { expired: false, over: 0 });
  assert.deepEqual(leaseCheck(o, NOW + 70), { expired: true, over: 60, to: "ctx:boss" });
  assert.deepEqual(leaseCheck({ ...o, lease: 0 }, NOW + 1e9), { expired: false, over: 0 });
  assert.deepEqual(ownerRenew(o, NOW + 100), { ...o, at: NOW + 100, lease: NOW + 160 });
});

test("等主人只读 state: \"现在\" 写【待评审】而 state=doing 不算; 结了的不算", () => {
  assert.equal(topicWaitCore({ status: "open", state: "doing" }), null);
  assert.equal(topicWaitCore({ status: "open", state: "wait_owner" }), "review");
  assert.equal(topicWaitCore({ status: "open", state: "wait_external" }), "external");
  assert.equal(topicWaitCore({ status: "done", state: "wait_owner" }), null);
});

test("证据链: 原话 → 验收 → 负责人 → 交付 → 实测, 缺环写缺什么", () => {
  const chain = topicChain({ acceptance: THREE, owner: { id: "ctx:a", name: "甲", lease: NOW - 12 * 60_000 } }, NOW);
  assert.deepEqual(chain.map((c) => [c.label, c.ok, c.text]), [
    ["原话", false, "没挂原话"],
    ["验收", false, "验收 1/3 通过"],
    ["负责人", false, "负责人租约已过期 12 分钟"],
    ["交付", false, "无 PR"],
    ["实测", false, "未实测"],
  ]);
  const full = topicChain({ source: [{ room: G, seq: 3, quote: "做个导出", by: "u" }], acceptance: [accept("a", "yes")], owner: { id: "ctx:a", name: "甲", lease: 0 }, delivery: [{ kind: "pr", ref: "#7", state: "merged", at: 1 }, { kind: "test", ref: "线上", state: "passed", at: 2 }] }, NOW);
  assert.ok(full.every((c) => c.ok), JSON.stringify(full));
  assert.equal(full[3]!.text, "PR 1");
});

test("外接令牌: 3 条验收 1 条通过时 --state closed 被拒 (403, 验收 1/3 通过); 改不了验收结果, 只能附证据", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G });
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "导出账单" })).id;
  assert.equal((await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${id}`, { acceptance: THREE })).status, 200, "主人能写验收结果");
  const closed = await g.req("PATCH", `/topics/${id}`, { state: "closed" });
  assert.equal(closed.status, 403);
  assert.match(String(closed.body.error), /验收 1\/3 通过/);
  const flip = await g.req("PATCH", `/topics/${id}`, { acceptance: THREE.map((a) => ({ ...a, passes: "yes" })) });
  assert.equal(flip.status, 403);
  assert.match(String(flip.body.error), /只能由验收路径写/);
  const ev = await g.req("PATCH", `/topics/${id}`, { acceptance: THREE.map((a) => (a.id === "b" ? { ...a, evidence: "单测 12 条过" } : a)) });
  assert.equal(ev.status, 200, "附证据可以");
  assert.equal(t.chats.topics.get(id)?.acceptance?.find((a) => a.id === "b")?.evidence, "单测 12 条过");
  assert.equal(t.chats.topics.get(id)?.state, undefined);
});

test("主人改 state 与交付留改卡记录并盖 lastProgressAt; 只改 \"现在\" 不盖; 回退 state 也过闸", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "导出账单" })).id;
  const path = `/api/v1/chats/${G}/topics/${id}`;
  await t.api(ownerWho, "PATCH", path, { now: "【待评审】" });
  assert.equal(t.chats.topics.get(id)?.lastProgressAt, undefined, "只改现在不算真进展");
  await t.api(ownerWho, "PATCH", path, { state: "wait_owner", delivery: [{ kind: "pr", ref: "#7", state: "open", at: 1, url: "https://github.com/o/r/pull/7" }] });
  const got = t.chats.topics.get(id) as Topic;
  assert.equal(got.state, "wait_owner");
  assert.ok(got.lastProgressAt && got.lastProgressAt > 0);
  const edits = ((await t.api(ownerWho, "GET", `${path}/edits`)).body as { edits: { id: number; field: string; after: unknown }[] }).edits;
  assert.deepEqual(edits.filter((e) => e.field === "state").map((e) => e.after), ["wait_owner"]);
  assert.match(renderTopicCard(got), /状态: 等主人 \(wait_owner\)/);
  // 有未过的验收时, 先进 closed 再回退回 closed 都过闸
  await t.api(ownerWho, "PATCH", path, { acceptance: [accept("a", "no")] });
  assert.equal((await t.api(ownerWho, "PATCH", path, { state: "closed" })).status, 403);
});

test("只读令牌改卡不能动 state", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "x" })).id;
  const ro = await t.grant({ kind: "room", channel: G }, ["read", "listen"]);
  assert.equal((await ro.req("PATCH", `/topics/${id}`, { state: "doing" })).status, 403);
});
