import assert from "node:assert/strict";
import { test } from "node:test";
import { agentWorkBusy, agentWorkOf, connectRoute, connectTaskOf, connectTokenBody, type ProgressCard } from "@hx-aioa/protocol";

// #779: 群里 Agent 在做的活 (切点 ui.chat.agent.work 的 core) 与只给定时巡群的任务框
const BOT = "ctx:g1";
const card = (issue: number, at: number, more: Partial<ProgressCard> = {}): ProgressCard => ({ issue, agent: "Muse", state: "working", origin: "group", at, ...more });

test("agentWorkOf: 服务端的卡与消息流里同一发送者的卡按 issue 合并, at 新的赢, 已完成的不显示", () => {
  assert.equal(agentWorkOf({ bot: { id: BOT }, cards: [] }), null, "没有卡就没有活");
  const server = card(12, 10, { title: "进度卡", url: "https://x/12", step: { done: 1, total: 4, title: "协议" } });
  const fresh = card(12, 20, { title: "进度卡", url: "https://x/12", step: { done: 2, total: 4, title: "服务端" }, ckpt: { phase: "impl", text: "接口写好", at: 20 }, pr: { number: 40, url: "https://x/pull/40" } });
  const w = agentWorkOf({ bot: { id: BOT, card: server }, cards: [{ from: BOT, card: fresh }, { from: "ctx:other", card: card(99, 30) }] })!;
  assert.deepEqual([w.issue, w.title, w.step, w.ratio, w.note, w.pr?.number, w.line], [12, "#12 进度卡", "第 3/4 步 · 服务端", 0.5, "实现: 接口写好", 40, "#12 · 第 3/4 步 · 服务端 · 工作中"]);
  assert.deepEqual(w.state, { key: "working", label: "工作中", tone: "primary" });
  assert.equal(agentWorkOf({ bot: { id: BOT, card: fresh }, cards: [{ from: BOT, card: server }] })!.step, "第 3/4 步 · 服务端", "消息流里旧的不盖过服务端新的");
  assert.equal(agentWorkOf({ bot: { id: BOT, card: server }, cards: [{ from: BOT, card: { ...fresh, state: "done" } }] }), null, "同一个 issue 合入收卡后消失");
  const other = agentWorkOf({ bot: { id: BOT, card: card(7, 5) }, cards: [{ from: BOT, card: card(12, 50, { state: "done" }) }] })!;
  assert.equal(other.issue, 7, "别的 issue 收了, 还开着的那张照旧");
  assert.equal(agentWorkOf({ bot: { id: BOT }, cards: [{ from: BOT, card: card(5, 1) }, { from: BOT, card: card(6, 2) }] })!.issue, 6, "多张开着的取最新");
});

test("agentWorkOf: 卡点优先于检查点, 都没有时用此刻动态; 没计划不写第几步; 在做与需要你看算在干活", () => {
  const b = agentWorkOf({ bot: { id: BOT, card: card(3, 1, { state: "blocked", blocker: "等你定配色", ckpt: { phase: "impl", text: "x", at: 1 } }) }, cards: [], live: "正在跑测试" })!;
  assert.deepEqual([b.note, b.state.tone, b.line, agentWorkBusy(b)], ["等你定配色", "warning", "#3 · 需要你看", true]);
  const q = agentWorkOf({ bot: { id: BOT, card: card(3, 1, { state: "queued" }) }, cards: [], live: " 正在读 issue " })!;
  assert.deepEqual([q.note, q.step, q.ratio, q.title, agentWorkBusy(q)], ["正在读 issue", undefined, undefined, "#3", false]);
});

test("接入任务框只属于定时巡群, 本地与用户触发的颁发请求不带任务", () => {
  assert.equal(connectTaskOf(connectRoute("local")), null);
  assert.equal(connectTaskOf(connectRoute("cloud-user")), null);
  assert.equal(connectTaskOf(connectRoute("cloud-poll"))?.required, true);
  assert.equal(connectTaskOf(connectRoute("cloud-poll", "push"))?.required, true);
  assert.equal("task" in connectTokenBody("cloud-user", "1001", "Grok", "grok"), false);
});

test("agentWorkOf: 没有卡时画服务端给的此刻进度 (#807); 卡优先; 没有 issue 时标题用当前那步, 次行不带 #", () => {
  const progress = { state: "working" as const, step: { done: 1, total: 4, title: "服务端" }, ckpt: { phase: "impl", text: "接口写好", at: 9 }, branch: "hxoa/aioa-9a14e957", at: 9 };
  const w = agentWorkOf({ bot: { id: BOT, progress }, cards: [] })!;
  assert.deepEqual([w.issue, w.title, w.step, w.note, w.line, agentWorkBusy(w)], [undefined, "服务端", "第 2/4 步 · 服务端", "实现: 接口写好", "第 2/4 步 · 服务端 · 工作中", true]);
  assert.equal(w.fresh, true, "心跳此刻的进度, 右栏不按在线状态写离线");
  const n = agentWorkOf({ bot: { id: BOT, progress: { ...progress, issue: 807, title: "无卡进度", url: "https://x/807" } }, cards: [] })!;
  assert.deepEqual([n.issue, n.title, n.url, n.step, n.line], [807, "#807 无卡进度", "https://x/807", "第 2/4 步 · 服务端", "#807 · 第 2/4 步 · 服务端 · 工作中"]);
  const bare = agentWorkOf({ bot: { id: BOT, progress: { state: "working", ckpt: { phase: "test", text: "跑单测", at: 1 }, at: 1 } }, cards: [] })!;
  assert.deepEqual([bare.title, bare.note, bare.line], ["跑单测", undefined, "工作中"], "标题就是检查点时不再重复一行");
  const carded = agentWorkOf({ bot: { id: BOT, card: card(12, 1), progress }, cards: [] })!;
  assert.deepEqual([carded.issue, carded.fresh], [12, undefined], "有卡用卡");
});

test("agentWorkOf: 第几步后面总跟步骤名, 空词不当名字也不当动态 (#879)", () => {
  const items = card(879, 5, { step: { done: 2, total: 7, items: ["读代码", "改协议", "对齐插件首页呈现", "改 Web", "改安卓", "截图", "合入"] }, ckpt: { phase: "step", text: "start", at: 5 } });
  const w = agentWorkOf({ bot: { id: BOT, card: items }, cards: [], live: "上游已开始" })!;
  assert.deepEqual([w.step, w.note], ["第 3/7 步 · 对齐插件首页呈现", undefined], "没上报标题时取计划项, start 与上游已开始不显示");
  const bare = agentWorkOf({ bot: { id: BOT, progress: { state: "working", step: { done: 2, total: 7, title: "start" }, ckpt: { phase: "step", text: "start", at: 1 }, at: 1 } }, cards: [], live: "工作中" })!;
  assert.deepEqual([bare.step, bare.title, bare.note], ["第 3/7 步 · 未上报步骤名", "未上报步骤名", undefined], "真没上报步骤名时明说, 不摆空词");
});
