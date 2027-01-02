import assert from "node:assert/strict";
import { test } from "node:test";
import { DISPATCH_PAUSED_TEXT, SETTING_ADVANCE_MODE, SETTING_DISPATCH_PAUSED, budgetCheckCore, stallJudgeCore, type CtxGatewayAgent, type CtxGrant, type TodoInput, type TodoItem } from "@hx-aioa/protocol";
import { advanceReady, advanceRound } from "../src/ctx/advance";
import { budgetOver, budgetTurn } from "../src/ctx/budget";
import { passGate } from "../src/ctx/dispatch-gate";
import { forwardMention } from "../src/ctx/grant-points";
import { autoSwap } from "../src/ctx/auto-swap";
import { dispatch } from "../src/ctx/dispatch";
import { notePrint, stallRound } from "../src/ctx/stall";

// #2424 推进器与护栏: 前置做完自动派 (影子只记), 停滞指纹只记候选, 预算熔断后拒派, 急停管住所有出口
const NOW = 100 * 3_600_000;
const row = (id: string, state: TodoItem["state"], after?: string[], topic?: number): TodoItem => ({ id, title: `活${id}`, state, prio: "normal" as TodoItem["prio"], created: 0, updated: 0, leadId: "pm", lead: "NeKo-PM", ...(after ? { after } : {}), ...(topic ? { topic } : {}) }) as TodoItem;
const agent = (id: string, over: Partial<CtxGatewayAgent> = {}): CtxGatewayAgent => ({ gateway: "gw", gatewayName: "gw", agentId: id, name: `人${id}`, busy: false, attached: true, quotaLeft: 90, quotaMeters: [{ unit: "token", limit: 10_000_000, used: 0 }], ...over }) as CtxGatewayAgent;
const pm = { id: "pm", uid: "u_owner", name: "NeKo-PM", kind: "cloud-user", scope: { kind: "room", channel: "r1" }, perms: ["read", "send", "dispatch"], expires: NOW * 2, created: 0 } as unknown as CtxGrant;

type World = { rows: TodoItem[]; settings: Record<string, unknown>; posted: { channel: string; text: string }[]; sent: string[]; forwarded: number; topics: Map<number, object>; kv: Map<string, unknown> };

function world(rows: TodoItem[], settings: Record<string, unknown> = {}): { w: World; core: never } {
  const w: World = { rows, settings, posted: [], sent: [], forwarded: 0, topics: new Map(), kv: new Map() };
  const todos = {
    list: () => w.rows,
    upsert: (_g: string, inputs: TodoInput[]) => {
      for (const i of inputs) w.rows = w.rows.map((t) => (t.id === i.id ? ({ ...t, ...i } as TodoItem) : t));
      return { todos: [], rev: 0 };
    },
  };
  const aspects = (p: string) => {
    if (p === "ctx.dispatch.agents") return [{ plugin: "t", run: async () => ({ agents: [agent("a1"), agent("a2", { busy: true }), agent("a3")] }) }];
    if (p === "ctx.dispatch.send") return [{ plugin: "t", run: async (x: { req: { agentId: string; text: string } }) => (w.sent.push(`${x.req.agentId}:${x.req.text.split("\n")[0]}`), { messageId: "m", gateway: "gw", agentId: x.req.agentId }) }];
    return [];
  };
  const core = {
    users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
    kernel: { isEnabled: () => true },
    config: { settings: async () => w.settings, storage: { get: async (k: string) => w.kv.get(k), put: async (k: string, v: unknown) => void w.kv.set(k, v) } },
    l2a: { aspects, get: () => ({ todos }) },
    ctx: { store: { grant: (id: string) => (id === "pm" ? pm : null), bridgeOf: () => null, update: () => undefined }, forward: async () => ((w.forwarded += 1), { handled: true }) },
    chats: { topics: { get: (id: number) => w.topics.get(id) } },
    pipeline: { fromInput: async (input: { channel: string; data?: { title?: string } }) => void w.posted.push({ channel: input.channel, text: String(input.data?.title) }) },
  } as never;
  return { w, core };
}

test("#2424 可派集合: 前置都 done 的待开工行才进, 前置没完成的挂 after; 没前置或没有派活方的不进", () => {
  const rows = [row("A", "done"), row("B", "open", ["A"]), row("C", "open", ["B"]), row("D", "open"), { ...row("E", "open", ["A"]), leadId: undefined } as unknown as TodoItem];
  const plan = advanceReady({ now: NOW, rows, roomOf: () => "r1", topicOf: () => undefined, over: new Set() });
  assert.deepEqual(plan.ready.map((r) => [r.id, r.room, r.after]), [["B", "r1", ["活A"]]]);
  assert.deepEqual(plan.held, [{ id: "C", why: "after" }]);
  const verify = advanceReady({ now: NOW, rows: [row("A", "needs_verify"), row("B", "open", ["A"])], roomOf: () => "r1", topicOf: () => undefined, over: new Set() });
  assert.deepEqual([verify.ready, verify.held], [[], [{ id: "B", why: "after" }]], "前置只是待验收 (#2422) 不派");
});

test("#2424 可派集合: 议题有有效负责人租约, 在等主人, 预算熔断的都挂着", () => {
  const rows = [row("A", "done"), row("B", "open", ["A"], 1), row("C", "open", ["A"], 2), row("D", "open", ["A"], 3), row("E", "open", ["A"], 4)];
  const topics = new Map([[1, { id: 1, owner: { id: "x", lease: NOW + 1 }, wait: false }], [2, { id: 2, wait: true }], [4, { id: 4, owner: { id: "x", lease: NOW - 1 }, wait: false }]]);
  const plan = advanceReady({ now: NOW, rows, roomOf: () => "r1", topicOf: (id) => topics.get(id), over: new Set([3]) });
  assert.deepEqual(plan.held.map((h) => [h.id, h.why]), [["B", "lease"], ["C", "wait"], ["D", "budget"]]);
  assert.deepEqual(plan.ready.map((r) => r.id), ["E"], "租约过期的照派");
});

test("#2424 影子模式: A → B → C 只完成 A, 日志里本来会派 B 给空闲有额度的人, 群里不出派活消息, 也没真发", async () => {
  const { w, core } = world([row("A", "done"), row("B", "open", ["A"]), row("C", "open", ["B"])]);
  const r = await advanceRound(core, "u_owner", NOW);
  assert.equal(r.mode, "shadow");
  assert.deepEqual(r.advanced.map((a) => [a.id, a.outcome, a.to]), [["B", "would", "人a1"]]);
  assert.deepEqual([w.sent, w.posted], [[], []]);
  assert.equal(w.rows.find((t) => t.id === "B")!.state, "open", "影子不改看板");
});

test("#2424 生效模式: 无人点名, A 完成后派 B, B 完成后派 C, 每次群里一条说明, 看板行写上负责人", async () => {
  const { w, core } = world([row("A", "done"), row("B", "open", ["A"]), row("C", "open", ["B"])], { [SETTING_ADVANCE_MODE]: "on" });
  const done = (id: string) => (w.rows = w.rows.map((t) => (t.id === id ? { ...t, state: "done" } : t)));
  assert.deepEqual((await advanceRound(core, "u_owner", NOW)).advanced.map((a) => [a.id, a.outcome, a.to]), [["B", "sent", "人a1"]]);
  assert.deepEqual((await advanceRound(core, "u_owner", NOW + 1)).advanced, [], "B 在做, C 的前置没完成");
  done("B");
  assert.deepEqual((await advanceRound(core, "u_owner", NOW + 2)).advanced.map((a) => [a.id, a.outcome, a.to]), [["C", "sent", "人a1"]]);
  done("C");
  assert.deepEqual(w.rows.map((t) => [t.id, t.state, t.who]), [["A", "done", undefined], ["B", "done", "人a1"], ["C", "done", "人a1"]]);
  assert.deepEqual(w.sent, ["a1:看板「活B」的前置 「活A」 已完成", "a1:看板「活C」的前置 「活B」 已完成"]);
  assert.deepEqual(w.posted.map((p) => [p.channel, p.text]), [["r1", "已派「活B」给 人a1 (因为前置 「活A」 已完成)"], ["r1", "已派「活C」给 人a1 (因为前置 「活B」 已完成)"]]);
});

test("#2424 同一轮两条可派的不派给同一个人; 第一个发不成换下一个", async () => {
  const { w, core } = world([row("A", "done"), row("B", "open", ["A"]), row("C", "open", ["A"])], { [SETTING_ADVANCE_MODE]: "on" });
  const r = await advanceRound(core, "u_owner", NOW);
  assert.deepEqual(r.advanced.map((a) => [a.id, a.to]), [["B", "人a1"], ["C", "人a3"]]);
  assert.equal(w.sent.length, 2);
});

test("#2424 停滞指纹: 同一 diff 与工具序列反复上报 (动静一直新) 记成候选; 没配阈值不判停滞, 配了够数才判; 没指纹不判", async () => {
  const same = (at: number) => ({ at, diffHash: "d1", testsPassed: 3, toolSeq: "t1" });
  assert.deepEqual(stallJudgeCore([same(1), same(2), same(3)]), { stalled: false, candidate: true, same: 3, why: "指纹连续 3 次不变 (diff 与工具调用都没变)" });
  assert.equal(stallJudgeCore([same(1), same(2), same(3)], 3).stalled, true);
  assert.equal(stallJudgeCore([same(1), { ...same(2), diffHash: "d2" }]).candidate, false);
  assert.equal(stallJudgeCore([{ at: 1 }, { at: 2 }]).candidate, false);
  const { core } = world([]);
  for (let i = 0; i < 3; i++) notePrint(core, "pm", same(i));
  notePrint(core, "other", { at: 1 });
  assert.deepEqual(await stallRound(core, "u_owner"), [{ who: "NeKo-PM", same: 3, stalled: false }]);
});

test("#2424 预算: 议题写了 budget.turns, 合成超出后转 failed:budget, 群里一条需要主人; 之后对它的派活与转发被拒", async () => {
  assert.deepEqual(budgetCheckCore({ turns: 2 }, { turns: 2, tokens: 0, since: 0 }, 1), { ok: false, over: "turns" });
  assert.deepEqual(budgetCheckCore(undefined, { turns: 99, tokens: 0, since: 0 }, 1), { ok: true });
  const { w, core } = world([row("A", "done"), row("B", "open", ["A"], 7)], { [SETTING_ADVANCE_MODE]: "on" });
  w.topics.set(7, { id: 7, budget: { turns: 2 } });
  const g = { ...pm, scope: { kind: "room", channel: "r1", topic: 7 } } as CtxGrant;
  await budgetTurn(core, g, NOW);
  assert.equal(await budgetOver(core, 7), undefined);
  await budgetTurn(core, g, NOW);
  assert.equal(await budgetOver(core, 7), "turns");
  assert.match(w.posted.at(-1)!.text, /议题 #7 预算用完 \(回合数, 已用 2 回合\), 已转 failed:budget/);
  assert.equal((await advanceRound(core, "u_owner", NOW)).advanced.length, 0, "推进器不派熔断的议题");
  assert.deepEqual(await forwardMention(core, { grant: g, channel: "r1", seq: 1, by: "u_owner", text: "@人a1 接着干" }), { handled: true });
  assert.equal(w.forwarded, 0, "转发被拦");
  const req = new Request("https://x/api/v1/ctx/dispatch", { method: "POST", body: JSON.stringify({ gateway: "gw", agentId: "a1", text: "干活" }) });
  await assert.rejects(dispatch({ core, grant: g, req, url: new URL(req.url), params: [] } as never), /议题 #7 预算用完/);
  assert.deepEqual(w.sent, []);
  await budgetTurn({ ...(core as object) } as never, { ...g, scope: { kind: "room", channel: "r1", topic: 8 } } as CtxGrant, NOW);
  assert.equal(w.kv.has("advance_budget") && Object.keys(w.kv.get("advance_budget") as object).includes("8"), false, "没写预算的议题不记");
});

test("#2424 急停: 派活, 群里 @ 转发, 对账自动换人, 推进器四个出口都不投递, 各留一条已暂停未投递; 关了恢复", async () => {
  const { w, core } = world([row("A", "done"), row("B", "open", ["A"])], { [SETTING_DISPATCH_PAUSED]: true, [SETTING_ADVANCE_MODE]: "on" });
  const req = () => new Request("https://x/api/v1/ctx/dispatch", { method: "POST", body: JSON.stringify({ gateway: "gw", agentId: "a1", text: "干活" }) });
  await assert.rejects(dispatch({ core, grant: pm, req: req(), url: new URL("https://x"), params: [] } as never), new RegExp(DISPATCH_PAUSED_TEXT));
  assert.deepEqual(await forwardMention(core, { grant: pm, channel: "r1", seq: 1, by: "u_owner", text: "@NeKo-PM 看看" }), { handled: true });
  const bridged = { ...pm, id: "b1", name: "人a1", target: { gateway: "gw", agentId: "a1" } } as CtxGrant;
  assert.equal(await autoSwap(core, { g: bridged as never, why: "没报到", seq: 1 }, NOW), undefined);
  const adv = await advanceRound(core, "u_owner", NOW);
  assert.deepEqual(adv.advanced.map((a) => [a.id, a.outcome, a.err]), [["B", "paused", DISPATCH_PAUSED_TEXT]]);
  assert.deepEqual([w.sent, w.forwarded], [[], 0]);
  assert.deepEqual(w.posted.map((p) => p.text), [`${DISPATCH_PAUSED_TEXT}: 派活 → a1`, `${DISPATCH_PAUSED_TEXT}: 群里 @ 转发 → NeKo-PM`, `${DISPATCH_PAUSED_TEXT}: 对账自动换人 → 人a1`, `${DISPATCH_PAUSED_TEXT}: 推进器派活 → 人a1`]);
  w.settings[SETTING_DISPATCH_PAUSED] = false;
  assert.equal(await passGate(core, { uid: "u_owner", exit: "dispatch.send", by: "ctx:pm", room: "r1" }), null);
  assert.deepEqual(await forwardMention(core, { grant: pm, channel: "r1", seq: 2, by: "u_owner", text: "@NeKo-PM 看看" }), { handled: true });
  assert.equal(w.forwarded, 1, "恢复后照常转发");
  assert.deepEqual((await advanceRound(core, "u_owner", NOW)).advanced.map((a) => a.outcome), ["sent"]);
});
