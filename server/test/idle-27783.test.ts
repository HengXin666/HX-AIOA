import assert from "node:assert/strict";
import { test } from "node:test";
import { idleWaitHead, type CtxAgentBridge, type CtxIdleScan } from "@hx-aioa/protocol";
import { idleRound } from "../src/ctx/idle-run";
import { idleJudge, idleText, topicWaitOf, type IdleFacts, type IdleTopic } from "../src/ctx/idle-watch";

// #27783: 13:00 对账把卡上写明【评审件·待评审】的 7 件和等主人注册 bgm OAuth 应用的 #8710 报成没人干活并列空闲可点名; 等主人的要单列, 不报停滞, 不建议派活
// #2423 起等主人只读议题 state (wait_owner 评审, wait_external 本人动作), "现在" 一栏写什么都不认
const NOW = 10 * 3_600_000;
const OLD = NOW - 573 * 60_000;
const OWNER = "Heng_Xin";
const issue = (n: number) => ({ kind: "issue" as const, url: `https://github.com/HengXin666/HX-AIOA/issues/${n}` });
const topic = (id: number, over: Partial<IdleTopic> = {}): IdleTopic => ({ id, room: "r1", title: `活${id}`, by: "ctx:pm", last: OLD, links: [], ...over });
const spare = (name: string): CtxAgentBridge => ({ id: name, name, room: "r1", topic: 2, state: "idle", lastActive: OLD });
const facts = (over: Partial<IdleFacts>): IdleFacts => ({ now: NOW, topics: [], bridges: [], fails: [], board: [], closed: new Set(), dispatchers: new Map(), leadRoom: new Map(), owner: OWNER, ...over });
const REVIEW_IDS = [25381, 25768, 25810, 25784, 24456, 24451, 23915];

test("#27783 卡上写明待评审的 7 件: 不报没人干活, 不列空闲可点名, 单列等 Heng_Xin 评审并带决策链接, 不 @ 人", () => {
  const topics = REVIEW_IDS.map((id, i) => topic(id, { state: "wait_owner", links: i === 0 ? [issue(1818)] : [] }));
  const r = idleJudge(facts({ topics, bridges: [spare("产品调研-小图")] }));
  assert.deepEqual(r.items.map((i) => [i.kind, i.topic]), REVIEW_IDS.map((id) => ["wait", id]));
  assert.ok(r.items.every((i) => !/没人在干活|空闲可点名/.test(i.text) && i.to.length === 0));
  assert.equal(r.items[0]!.text, "议题 #25381「活25381」 等 Heng_Xin 评审: https://github.com/HengXin666/HX-AIOA/issues/1818");
  assert.equal(r.items[1]!.text, "议题 #25768「活25768」 等 Heng_Xin 评审: 议题 #25768", "没挂链接就给议题号");
  assert.equal(r.idleAll, false, "只有等主人的不算整站无人干活");
});

test("#27783 等主人本人外部动作 (#8710 等注册 bgm OAuth 应用): state=wait_external 单列本人动作, 不报 573 分钟没人干", () => {
  const r = idleJudge(facts({ topics: [topic(8710, { room: "r2", title: "bgm.tv", state: "wait_external" })], bridges: [{ ...spare("插件开发-白羽"), room: "r2" }] }));
  assert.deepEqual(r.items.map((i) => [i.kind, i.text]), [["wait", "议题 #8710「bgm.tv」 等 Heng_Xin 本人动作: 议题 #8710"]]);
});

test("#2423 等主人的链接取关联与交付, 不从 \"现在\" 里抠", () => {
  const delivery = [{ kind: "pr" as const, ref: "#7", url: "https://github.com/HengXin666/HX-AIOA/pull/7", state: "open", at: OLD }];
  const r = idleJudge(facts({ topics: [topic(5, { state: "wait_owner", delivery })] }));
  assert.equal(r.items[0]!.text, "议题 #5「活5」 等 Heng_Xin 评审: https://github.com/HengXin666/HX-AIOA/pull/7");
});

test("#27783 真停滞照报, 照列空闲可点名; state 改回 doing 后恢复正常判定", () => {
  const stuck = idleJudge(facts({ topics: [topic(9)], bridges: [spare("甲")] }));
  assert.match(stuck.items[0]!.text, /573 分钟没人在干活: 议题里没有接入的 Agent; 空闲可点名: 甲/);
  assert.deepEqual(stuck.items[0]!.to, ["ctx:pm"]);
  const marked = idleJudge(facts({ topics: [topic(9, { state: "wait_owner" })] }));
  assert.equal(marked.items[0]!.kind, "wait");
  const cleared = idleJudge(facts({ topics: [topic(9, { state: "doing" })], bridges: [spare("甲")] }));
  assert.equal(cleared.items[0]!.kind, "idle", "点头后 state 改回 doing, 没人干就照常报");
  const verify = idleJudge(facts({ topics: [topic(9, { state: "verify" })], bridges: [spare("甲")] }));
  assert.equal(verify.items[0]!.kind, "idle", "待验收不是等主人");
});

test("#27783 等主人的不提示可结单, 看板标题写明等主人的不报假进行中", () => {
  const closed = new Set(["hengxin666/hx-aioa#1780"]);
  const r = idleJudge(facts({ topics: [topic(24789, { state: "wait_owner", links: [issue(1780)] })], closed }));
  assert.deepEqual(r.items.map((i) => i.kind), ["wait"], "issue 关了但主人没点头, 不是可结单");
  // 看板行读它所属议题的 state (#2423), 标题写什么不认
  const board = [{ id: "t1", title: "【待评审】评审件机制", state: "doing" as const, who: "人b1", updated: OLD, leadId: "pm", topic: 24789 }];
  const bf = { board, bridges: [{ ...spare("人b1"), topic: undefined } as CtxAgentBridge], leadRoom: new Map([["pm", "r9"]]) };
  assert.deepEqual(idleJudge(facts({ ...bf, waitOf: (id) => (id === 24789 ? "review" : null) })).items, [], "所属议题在等主人, 不报假进行中");
  assert.deepEqual(idleJudge(facts({ ...bf, waitOf: () => null })).items.map((i) => i.kind), ["board"], "所属议题没在等, 标题写【待评审】也照报");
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

test("#27783 #2423 自动换人与对账共用的议题判定: 只读 state, \"现在\" 写【待评审】而 state=doing 不算等主人", () => {
  const cards: Record<number, { status: string; state?: string; card: { now?: string } }> = {
    25381: { status: "open", state: "wait_owner", card: {} },
    8710: { status: "open", state: "wait_external", card: {} },
    9: { status: "open", state: "doing", card: { now: "【评审件·待评审】等 Heng_Xin 点头" } },
    7: { status: "done", state: "wait_owner", card: {} },
  };
  const core = { chats: { topics: { get: (id: number) => cards[id] } } } as never;
  assert.deepEqual([25381, 8710, 9, 7, undefined].map((t) => topicWaitOf(core, t)), ["review", "external", null, null, null]);
});
