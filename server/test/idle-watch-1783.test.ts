import assert from "node:assert/strict";
import { test } from "node:test";
import { IDLE_AFTER_MS, IDLE_ALL_TEXT, IDLE_REPEAT_MS, type CtxAgentBridge, type CtxIdleScan, type DispatchFailRow } from "@hx-aioa/protocol";
import { idleWatch } from "../src/ctx/idle-run";
import { ghKey, idleDue, idleJudge, type IdleFacts, type IdleTopic } from "../src/ctx/idle-watch";

// #1783 没人干活自动提醒调度方: 判卡点只读事实, 提醒只 @ 调度方, 同一卡点 3 小时内不重复
const NOW = 10 * 3_600_000;
const OLD = NOW - IDLE_AFTER_MS - 60_000;
const topic = (id: number, over: Partial<IdleTopic> = {}): IdleTopic => ({ id, room: "r1", title: `活${id}`, by: "ctx:pm", last: OLD, links: [], ...over });
const bridge = (id: string, topicId: number, state: CtxAgentBridge["state"], lastActive = OLD, reason?: string): CtxAgentBridge => ({ id, name: `人${id}`, room: "r1", topic: topicId, state, lastActive, ...(reason ? { reason } : {}) });
const facts = (over: Partial<IdleFacts>): IdleFacts => ({ now: NOW, topics: [], bridges: [], fails: [], board: [], closed: new Set(), dispatchers: new Map(), leadRoom: new Map(), ...over });
const fail = (topicId: number, kind: DispatchFailRow["kind"]): DispatchFailRow => ({ gateway: "g", agentId: "a", name: "小甲", kind, count: 1, at: NOW - 60_000, said: "", room: "r1", seq: 1, topic: topicId });

test("#1783 议题无人干活超过 30 分钟出卡点并写清卡在哪; 有人在干活或刚有动静的不出", () => {
  const r = idleJudge(facts({
    topics: [topic(1), topic(2), topic(3), topic(4, { last: NOW - 60_000 }), topic(5)],
    bridges: [bridge("b1", 1, "timeout"), bridge("b2", 2, "working", NOW), bridge("b5", 5, "error", OLD, "额度用完")],
    fails: [fail(3, "no_workspace"), fail(1, "policy_refused")],
  }));
  const by = new Map(r.items.map((i) => [i.topic, i.text]));
  assert.deepEqual([...by.keys()], [1, 3, 5]);
  assert.match(by.get(1)!, /人b1 叫不醒.*小甲 策略拒接/);
  assert.match(by.get(3)!, /小甲 工作区没开/);
  assert.match(by.get(5)!, /人b5 出错: 额度用完/);
  assert.deepEqual(r.items.map((i) => i.to), [["ctx:pm"], ["ctx:pm"], ["ctx:pm"]], "议题是调度 Agent 开的就 @ 它");
  assert.equal(r.idleAll, false, "还有人在干活");
});

test("#1783 待报到超时算卡点 (人员池里它算在干活); 没人接写明; 整站无人干活首行点明", () => {
  const r = idleJudge(facts({ topics: [topic(7), topic(8)], bridges: [bridge("b7", 7, "pending", OLD, "接入说明已送达, 还没报到")] }));
  assert.deepEqual(r.items.map((i) => [i.kind, i.topic]), [["pending", 7], ["idle", 8]]);
  assert.match(r.items[0]!.text, /人b7 待报到已 \d+ 分钟 \(接入说明已送达, 还没报到\)/);
  assert.match(r.items[1]!.text, /议题里没有接入的 Agent/);
  assert.equal(r.idleAll, true);
});

test("#1783 主人开的议题不 @ 主人, 改 @ 本群调度令牌; 没有调度方可 @ 就不出", () => {
  const owner = topic(9, { by: "u_owner" });
  assert.deepEqual(idleJudge(facts({ topics: [owner], dispatchers: new Map([["r1", ["pm2"]]]) })).items.map((i) => i.to), [["ctx:pm2"]]);
  assert.deepEqual(idleJudge(facts({ topics: [owner] })).items, []);
});

test("#1783 关联 issue/PR 全部关闭或合入提示结单; 有一个开着的不提示", () => {
  const links = [{ kind: "issue" as const, url: "https://github.com/HengXin666/HX-AIOA/issues/12" }, { kind: "pr" as const, url: "https://github.com/hengxin666/hx-aioa/pull/13#x" }, { kind: "url" as const, url: "https://example.com" }];
  const closed = new Set(["hengxin666/hx-aioa#12", "hengxin666/hx-aioa#13"]);
  const done = idleJudge(facts({ topics: [topic(10, { links, last: NOW })], closed }));
  assert.deepEqual(done.items.map((i) => [i.kind, i.text]), [["close", "议题 #10「活10」 关联的 2 个 issue/PR 都已关闭或合入, 可结单"]]);
  const open = idleJudge(facts({ topics: [topic(10, { links, last: NOW })], closed: new Set(["hengxin666/hx-aioa#12"]) }));
  assert.deepEqual(open.items, []);
  assert.equal(ghKey("https://github.com/a/b/blob/main/x"), null);
});

test("#1783 看板进行中但负责人空闲: @ 派活方, 在它所在的群", () => {
  const board = [{ id: "t1", title: "修登录", state: "doing" as const, who: "人b1", updated: OLD, leadId: "pm" }, { id: "t2", title: "在做", state: "doing" as const, who: "人b2", updated: OLD, leadId: "pm" }];
  const r = idleJudge(facts({ board, bridges: [{ ...bridge("b1", 0, "idle"), topic: undefined } as CtxAgentBridge, bridge("b2", 0, "working", NOW)], leadRoom: new Map([["pm", "r9"]]) }));
  assert.deepEqual(r.items.map((i) => [i.kind, i.room, i.to]), [["board", "r9", ["ctx:pm"]]]);
});

test("#1783 去重: 3 小时内同一键不再送, 原因变了算新键; 过期记录删掉", () => {
  const it = (key: string) => ({ key, kind: "idle" as const, room: "r1", to: ["ctx:pm"], text: key });
  const a = idleDue([it("x"), it("y")], { x: NOW - 60_000, old: NOW - IDLE_REPEAT_MS }, NOW);
  assert.deepEqual([a.due.map((i) => i.key), Object.keys(a.sent).sort()], [["y"], ["x", "y"]]);
});

test("#1783 cron: 经切点判与送, 每群一条静音消息只 @ 调度方, 第二轮不重复; 切面可改送达", async () => {
  const posted: Array<{ input: Record<string, unknown>; origin: Record<string, unknown>; route: Record<string, unknown> }> = [];
  const scan: CtxIdleScan = { idleAll: true, items: [{ key: "idle:1", kind: "idle", room: "r1", topic: 1, to: ["ctx:pm"], text: "议题 #1「活1」 40 分钟没人在干活: 议题里没有接入的 Agent" }, { key: "close:2", kind: "close", room: "r2", topic: 2, to: ["ctx:pm"], text: "议题 #2 可结单" }] };
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  let quiet = false;
  const core = {
    users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
    ctx: { store: { grant: (id: string) => (id === "pm" ? { name: "NeKo-PM" } : null) } },
    pipeline: { fromInput: async (input: never, origin: never, route: never) => void posted.push({ input, origin, route }) },
    l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : p === "ctx.idle.alert" && quiet ? [{ plugin: "t", run: async () => ({ sent: false }) }] : []) },
  } as never;
  assert.equal(await idleWatch(core, storage, NOW), 2);
  assert.deepEqual(posted.map((p) => [p.input.channel, p.input.mentions, p.origin.by, (p.origin.source as { id: string }).id, p.route.action]), [["r1", ["ctx:pm"], undefined, "system:idle", "silent"], ["r2", ["ctx:pm"], undefined, "system:idle", "silent"]], "系统身份发, 不带主人 by (#2053)");
  const text = String((posted[0]!.input.data as { text?: string; summary?: string }).text ?? JSON.stringify(posted[0]!.input));
  assert.ok(text.includes("@NeKo-PM") && text.includes(IDLE_ALL_TEXT), text);
  assert.equal(await idleWatch(core, storage, NOW + 60_000), 0, "同一卡点不重复");
  quiet = true;
  assert.equal(await idleWatch(core, storage, NOW + IDLE_REPEAT_MS + 1), 0, "切面把送达改成静默");
});

test("#1853 送达后没报到超时 (人员池超时未回复, 不算忙) 照样单列卡点, 写的是没报到不是叫不醒", () => {
  const r = idleJudge(facts({ topics: [topic(9)], bridges: [bridge("b9", 9, "timeout", NOW - 60_000, "接入说明送达 16 分钟没报到, 不算忙, 可换人 (hxaioa ctx swap)")] }));
  assert.deepEqual(r.items.map((i) => [i.kind, i.topic]), [["pending", 9]]);
  assert.match(r.items[0]!.text, /人b9 待报到已 .*接入说明送达 16 分钟没报到/);
  assert.doesNotMatch(r.items[0]!.text, /叫不醒/);
});
