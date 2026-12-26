import assert from "node:assert/strict";
import { test } from "node:test";
import { MENTION_AGENT_PREFIX, MENTION_REASON, POLL_AT_NOTE, pollAgentView, pollAtNote, pollChatNote, pollRelays, pollTaskTitle, type ChatAgent, type CtxGrantTarget, type EventInput, type MentionDeliveries, type Project } from "@hx-aioa/protocol";
import { cursorOf, pendingOf } from "../src/agent-cursor";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { messageInput } from "../src/api-events";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { ctxParts } from "../src/ctx/wire";
import type { CloudAgentHub } from "../src/cloud-agent/plugin";
import type { PluginContext } from "../src/plugins/sdk/types";
import { call, chatCore, memberWho, OWNER_UID } from "./chat-core";

// #752: 群里 @ 定时巡群云 Agent, 接了网关账号的马上投进它建定时任务的对话, 记为已处理; 没接的照旧等下一轮 next
const WS = "w:team";
const G1 = "1001";
const PEER = "u_two";
const KEY = "k_patrol";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p_task" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));
type Sent = { uid: string; gateway: string; accountId?: string; projectId?: string; title: string; text: string };

function setup(agent: Partial<ChatAgent>, o: { fail?: boolean; plugin?: boolean } = {}) {
  const t = chatCore([PEER]);
  const sent: Sent[] = [];
  const gateway = {
    plugin: "test",
    run: async (x: Sent) => {
      if (o.fail) throw new Error("网关离线");
      sent.push(x);
      return { accountId: x.accountId, projectId: x.projectId, messageId: "m1" };
    },
  };
  // 云 Agent 插件那一层: 本插件登记的网关只有 gw, 主人是群主
  const hub = { ownerOf: (g: string) => (g === "gw" ? OWNER_UID : null) } as unknown as CloudAgentHub;
  const ctx = { core: () => t.core } as unknown as PluginContext;
  const advice = SESSION_SEND_ASPECTS["agent.trigger.deliver"]!;
  const relay = { plugin: "cloud-agent", run: (input: never, next: never) => advice(hub, { point: "agent.trigger.deliver", input }, next, ctx) };
  const aspects = (p: string) => (p === "agent.session.send" ? [gateway] : p === "agent.trigger.deliver" && o.plugin !== false ? [relay] : []);
  const { ctx: svc } = ctxParts(t.sql, null, () => t.core, t.core.pipeline);
  Object.assign(t.core, { ctx: svc, config: { settings: async () => ({}) }, l2a: { aspects } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, PEER, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  t.chats.replaceChat({ channel: G1, title: "后端", updated: 1, agents: [{ keyId: KEY, sourceId: "s_patrol", name: "巡群", reads: [G1], created: 1, handled: 0, ...agent }] });
  const say = async (text: string, mentions = [MENTION_AGENT_PREFIX + KEY]) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const me = () => t.chats.chat(G1)!.agents!.find((a) => a.keyId === KEY)!;
  const pending = async () => (await pendingOf(t.core, G1, await cursorOf(t.core, G1, me()))).map((e) => e.seq);
  const status = async (seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, memberWho(PEER), "GET", `/api/v1/chats/${G1}/mentions/${seq}`)).body as MentionDeliveries).items;
  return { ...t, sent, say, pending, status };
}

test("接了网关账号的定时巡群: @ 它马上以网关主人身份投进任务对话, 带任务标题与回群方式, 记为已处理, 下一轮 next 不再给, 状态已送达", async () => {
  const t = setup({ target: TARGET, task: "每 2 小时看 v2ex 酷工作\n只推远程岗位" });
  const seq = await t.say("@巡群 这个帖子还有效吗");
  assert.equal(t.sent.length, 1, "投了一条");
  assert.deepEqual([t.sent[0]!.uid, t.sent[0]!.accountId, t.sent[0]!.projectId], [OWNER_UID, "acc", "p_task"], "以网关主人身份进它建定时任务的那个对话");
  assert.equal(t.sent[0]!.text.split("\n")[0], "关于每 2 小时看 v2ex 酷工作的任务: u_two 在群「后端」说: 这个帖子还有效吗", "任务标题取任务首行, 去掉 @ 它自己");
  assert.match(t.sent[0]!.text, new RegExp(`hxaioa send "<回复>" --reply ${seq}`), "写明怎么回到群里");
  assert.deepEqual(await t.pending(), [], "记为已处理, 下一轮不重复");
  assert.deepEqual((await t.status(seq)).map((d) => [d.id, d.name, d.state]), [[MENTION_AGENT_PREFIX + KEY, "巡群", "delivered"]]);
});

test("没接网关账号的定时巡群照旧: 不投, 留给下一轮 next, 状态等它来取 · 下一轮巡群处理", async () => {
  const t = setup({});
  const seq = await t.say("@巡群 在吗");
  assert.equal(t.sent.length, 0);
  assert.deepEqual(await t.pending(), [seq]);
  assert.deepEqual((await t.status(seq)).map((d) => [d.state, d.reason]), [["waiting", MENTION_REASON.patrol]]);
});

test("网关发不出去, 或没有插件接: 不记已处理, 下一轮 next 照旧处理", async () => {
  const fail = setup({ target: TARGET }, { fail: true });
  const a = await fail.say("@巡群 在吗");
  assert.deepEqual(await fail.pending(), [a], "发失败退回下一轮");
  assert.deepEqual((await fail.status(a)).map((d) => [d.state, d.reason]), [["waiting", MENTION_REASON.relaying]], "刚发的写正在转");
  const bare = setup({ target: TARGET }, { plugin: false });
  const b = await bare.say("@巡群 在吗");
  assert.equal(bare.sent.length, 0, "core 不接");
  assert.deepEqual(await bare.pending(), [b]);
});

test("只投 @ 它的: 没 @ 的, @全体的, 只有账号没有对话的都不投", async () => {
  const t = setup({ target: TARGET });
  await t.say("大家好", []);
  await t.say("@全体 开会", ["all"]);
  assert.equal(t.sent.length, 0);
  const half = setup({ target: { gateway: "gw", agentId: "a1", accountId: "acc" } });
  await half.say("@巡群 在吗");
  assert.equal(half.sent.length, 0, "没有任务对话不新开");
});

test("任务标题: 取任务原话第一行, 过长截短, 没写任务用名字", () => {
  assert.equal(pollTaskTitle({ name: "巡群", task: "\n  盯显卡价格  \n第二行" }), "盯显卡价格");
  assert.equal(pollTaskTitle({ name: "巡群", task: "一".repeat(40) }), `${"一".repeat(30)}…`);
  assert.equal(pollTaskTitle({ name: "巡群" }), "巡群");
});

test("@ 候选备注 (两端同 pollAtNote): 有账号与对话写马上转, 其余写下一轮巡群", () => {
  assert.equal(pollAtNote(pollRelays({ target: TARGET })), POLL_AT_NOTE.now);
  assert.equal(pollAtNote(pollRelays({ target: { gateway: "gw", agentId: "a1", accountId: "acc" } })), POLL_AT_NOTE.next);
  assert.equal(pollAtNote(pollRelays({})), POLL_AT_NOTE.next);
});

// #754: 成员可见名单只多给任务标题 (不给 target), 右栏模式标与临时窗口说明按它写
test("定时巡群名单: 接了网关账号才给任务标题, 弹窗说明写进了哪个任务对话", () => {
  const base = { keyId: KEY, name: "巡群", sourceId: "src_p", task: "盯显卡价格\n每小时" } as ChatAgent;
  const live = pollAgentView({ ...base, target: TARGET }, {});
  assert.equal(live.taskTitle, "盯显卡价格");
  assert.equal("target" in live, false);
  assert.equal(pollAgentView(base, {}).taskTitle, undefined);
  assert.equal(pollChatNote("盯显卡价格", true), "已转进它的「关于盯显卡价格的任务」对话, 它会在群里回复。");
  assert.match(pollChatNote("盯显卡价格", false), /会马上转进它的「关于盯显卡价格的任务」对话/);
});
