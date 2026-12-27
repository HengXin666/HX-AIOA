import assert from "node:assert/strict";
import { test } from "node:test";
import { idleWaitHead, type CtxAgentBridge, type CtxIdleScan } from "@hx-aioa/protocol";
import { idleRound } from "../src/ctx/idle-run";
import { idleJudge, idleText, idleWaitOf, topicWaitOf, type IdleFacts, type IdleTopic } from "../src/ctx/idle-watch";

// #27783: 13:00 对账把卡上写明【评审件·待评审】的 7 件和等主人注册 bgm OAuth 应用的 #8710 报成没人干活并列空闲可点名; 等主人的要单列, 不报停滞, 不建议派活
const NOW = 10 * 3_600_000;
const OLD = NOW - 573 * 60_000;
const OWNER = "Heng_Xin";
const REVIEW_NOW = "【评审件·待评审】图例与决策包已交, 等 Heng_Xin 点头, 点头前不实现";
const issue = (n: number) => ({ kind: "issue" as const, url: `https://github.com/HengXin666/HX-AIOA/issues/${n}` });
const topic = (id: number, over: Partial<IdleTopic> = {}): IdleTopic => ({ id, room: "r1", title: `活${id}`, by: "ctx:pm", last: OLD, links: [], ...over });
const spare = (name: string): CtxAgentBridge => ({ id: name, name, room: "r1", topic: 2, state: "idle", lastActive: OLD });
const facts = (over: Partial<IdleFacts>): IdleFacts => ({ now: NOW, topics: [], bridges: [], fails: [], board: [], closed: new Set(), dispatchers: new Map(), leadRoom: new Map(), owner: OWNER, ...over });
const REVIEW_IDS = [25381, 25768, 25810, 25784, 24456, 24451, 23915];

test("#27783 卡上写明待评审的 7 件: 不报没人干活, 不列空闲可点名, 单列等 Heng_Xin 评审并带决策链接, 不 @ 人", () => {
  const topics = REVIEW_IDS.map((id, i) => topic(id, { now: REVIEW_NOW, links: i === 0 ? [issue(1818)] : [] }));
  const r = idleJudge(facts({ topics, bridges: [spare("产品调研-小图")] }));
  assert.deepEqual(r.items.map((i) => [i.kind, i.topic]), REVIEW_IDS.map((id) => ["wait", id]));
  assert.ok(r.items.every((i) => !/没人在干活|空闲可点名/.test(i.text) && i.to.length === 0));
  assert.equal(r.items[0]!.text, "议题 #25381「活25381」 等 Heng_Xin 评审: https://github.com/HengXin666/HX-AIOA/issues/1818");
  assert.equal(r.items[1]!.text, "议题 #25768「活25768」 等 Heng_Xin 评审: 议题 #25768", "没挂链接就给议题号");
  assert.equal(r.idleAll, false, "只有等主人的不算整站无人干活");
});

test("#27783 等主人本人外部动作 (#8710 等注册 bgm OAuth 应用): 单列本人动作, 不报 573 分钟没人干", () => {
  for (const now of ["等 Heng_Xin 注册 bgm OAuth 应用拿 client id, 拿到后接着做", "【等主人外部动作】注册 bgm OAuth 应用"]) {
    const r = idleJudge(facts({ topics: [topic(8710, { room: "r2", title: "bgm.tv", now })], bridges: [{ ...spare("插件开发-白羽"), room: "r2" }] }));
    assert.deepEqual(r.items.map((i) => [i.kind, i.text]), [["wait", "议题 #8710「bgm.tv」 等 Heng_Xin 本人动作: 议题 #8710"]], now);
  }
});

test("#27783 真停滞照报, 照列空闲可点名; 标记去掉后恢复正常判定; 还要干活的标记 (待出图) 不算等主人", () => {
  const stuck = idleJudge(facts({ topics: [topic(9)], bridges: [spare("甲")] }));
  assert.match(stuck.items[0]!.text, /573 分钟没人在干活: 议题里没有接入的 Agent; 空闲可点名: 甲/);
  assert.deepEqual(stuck.items[0]!.to, ["ctx:pm"]);
  const marked = idleJudge(facts({ topics: [topic(9, { now: REVIEW_NOW })] }));
  assert.equal(marked.items[0]!.kind, "wait");
  const cleared = idleJudge(facts({ topics: [topic(9, { now: "已点头, 开始实现" })], bridges: [spare("甲")] }));
  assert.equal(cleared.items[0]!.kind, "idle", "点头后去掉标记, 没人干就照常报");
  assert.equal(idleWaitOf("【评审件·待出图】还没出图", OWNER), null);
  assert.equal(idleWaitOf("等 Heng_Xin 拍板 A 还是 B", OWNER), "review");
  assert.equal(idleWaitOf("【待决策】", OWNER), "review");
  assert.equal(idleWaitOf("【评审件·等 Heng_Xin 点头】", OWNER), "review", "主人名夹在中间也是评审, 不是本人动作");
  assert.equal(idleWaitOf("【等 Heng_Xin 外部动作】注册 bgm OAuth 应用", OWNER), "external");
  assert.equal(idleWaitOf("继续跑测试", OWNER), null);
  assert.equal(idleWaitOf(undefined, OWNER), null);
});

test("#27783 等主人的不提示可结单, 看板标题写明等主人的不报假进行中", () => {
  const closed = new Set(["hengxin666/hx-aioa#1780"]);
  const r = idleJudge(facts({ topics: [topic(24789, { now: REVIEW_NOW, links: [issue(1780)] })], closed }));
  assert.deepEqual(r.items.map((i) => i.kind), ["wait"], "issue 关了但主人没点头, 不是可结单");
  const board = [{ id: "t1", title: "【待评审】评审件机制", state: "doing" as const, who: "人b1", updated: OLD, leadId: "pm" }];
  const b = idleJudge(facts({ board, bridges: [{ ...spare("人b1"), topic: undefined } as CtxAgentBridge], leadRoom: new Map([["pm", "r9"]]) }));
  assert.deepEqual(b.items, []);
});

test("#27783 正文: 卡点在前 @ 调度方; 等主人的单列一段在后; 只有等主人的不 @ 任何人", () => {
  const stuck = { key: "idle:9:x", kind: "idle" as const, room: "r1", topic: 9, to: ["ctx:pm"], text: "议题 #9 573 分钟没人在干活" };
  const wait = { key: "wait:25381:review", kind: "wait" as const, room: "r1", topic: 25381, to: [], text: "议题 #25381 等 Heng_Xin 评审: 议题 #25381" };
  assert.equal(idleText(["NeKo-PM"], [stuck, wait], true, OWNER), ["@NeKo-PM 调度提醒 (每半小时对一次账):", "现在没有任何 Agent 在干活。", `- ${stuck.text}`, idleWaitHead(OWNER), `- ${wait.text}`].join("\n"));
  assert.equal(idleText([], [wait], false, OWNER), ["调度提醒 (每半小时对一次账):", idleWaitHead(OWNER), `- ${wait.text}`].join("\n"));
});

test("#27783 一轮对账: 等主人的那群只发不 @ 的单列, 送达簿收件人为空; 卡点的群照常 @", async () => {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const sent: { channel: string; mentions: string[]; data: { summary: string } }[] = [];
  const scan: CtxIdleScan = {
    idleAll: false,
    items: [
      { key: "wait:25381:review", kind: "wait", room: "r1", topic: 25381, to: [], text: "议题 #25381 等 Heng_Xin 评审: 议题 #25381" },
      { key: "idle:9:x", kind: "idle", room: "r2", topic: 9, to: ["ctx:pm"], text: "议题 #9 没人在干活" },
    ],
  };
  const core = {
    users: { ownerId: () => "u_owner", get: () => ({ name: OWNER }) },
    ctx: { store: { grant: (id: string) => (id === "pm" ? { name: "NeKo-PM" } : null) } },
    pipeline: { fromInput: async (i: { channel: string; mentions: string[]; data: { summary: string } }) => (sent.push(i), { seq: 100 + sent.length }) },
    l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : []) },
  } as never;
  const r = await idleRound(core, storage, NOW);
  assert.deepEqual(r.sent.map((s) => [s.room, s.to]), [["r1", []], ["r2", ["NeKo-PM"]]]);
  assert.deepEqual(sent.map((s) => [s.channel, s.mentions]), [["r1", []], ["r2", ["ctx:pm"]]]);
  assert.match(sent[0]!.data.summary, /^调度提醒 \(每半小时对一次账\):\n等 Heng_Xin 评审或本人动作 \(不算停滞, 不用派活\):/);
});

test("#27783 自动换人与对账共用的议题判定: 进行中且卡上写明等主人的才挡换人, 结了的或没写的照常换", () => {
  const cards: Record<number, { status: string; card: { now?: string } }> = { 25381: { status: "open", card: { now: REVIEW_NOW } }, 8710: { status: "open", card: { now: "等 Heng_Xin 注册 bgm OAuth 应用" } }, 9: { status: "open", card: {} }, 7: { status: "done", card: { now: REVIEW_NOW } } };
  const core = { chats: { topics: { get: (id: number) => cards[id] } } } as never;
  assert.deepEqual([25381, 8710, 9, 7, undefined].map((t) => topicWaitOf(core, t, OWNER)), ["review", "external", null, null, null]);
});
