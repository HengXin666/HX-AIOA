import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CtxGrantTarget } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #862: 桥接 Agent 在议题里被 @ 时转发正文带议题卡; 只读令牌能改 @ 过它的议题的卡, 不能改状态, 开, 结
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const tick = () => new Promise((r) => setTimeout(r, 20));

async function world() {
  const t = setup();
  const sent: { text: string }[] = [];
  const gateway = { plugin: "test", run: async (x: { text: string; projectId?: string }) => (sent.push(x), { accountId: "acc", projectId: x.projectId, messageId: `m${sent.length}` }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  const open = async (title: string, goal: string) => topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title, goal })).id;
  const id = await open("议题优化专项", "Agent 感知议题");
  const other = await open("别的事", "不相干");
  const g = await t.grant({ kind: "room", channel: G }, ["read"]);
  return { t, sent, id, other, g };
}

test("议题里 @ 桥接 Agent: 转发只传信息 (#875, AGENTS.md 4.9), 末尾一行在哪个议题, 不带卡与用法; 群流里 @ 不带", async () => {
  const { t, sent, id, g } = await world();
  t.ctx.store.update({ ...t.ctx.store.grant(g.id)!, target: TARGET, delivered: 1 }); // 接入说明直送到这个对话, 收过初始化 (#2061)
  for (const n of [1, 2]) {
    await t.post("@助手 看下这个议题", { topic: id, mentions: [ctxMention(g.id)] });
    await tick();
    assert.equal(sent.length, n);
    const text = sent.at(-1)!.text;
    assert.ok(text.endsWith(`\n(这句话在议题 #${id}「议题优化专项」里)`), "只多一行事实");
    assert.doesNotMatch(text, /## 议题|目标:|hxaioa|--set-now|仓库:/, "不注入卡与用法");
  }
  await t.post("@助手 群里叫你", { mentions: [ctxMention(g.id)] });
  await tick();
  assert.equal(sent.length, 3);
  assert.doesNotMatch(sent[2]!.text, /议题 #/, "群流里不带议题行");
});

test("只读令牌: @ 过它的议题能改卡与关联, 改状态, 结, 开新议题与别的议题都拒", async () => {
  const { t, id, other, g } = await world();
  assert.equal((await g.req("PATCH", `/topics/${id}`, { now: "在看" })).status, 403, "没被 @ 过不能改");
  await t.post("@助手 交给你", { topic: id, mentions: [ctxMention(g.id)] });
  const ok = await g.req("PATCH", `/topics/${id}`, { now: "在改转发", links: [{ kind: "issue", url: "https://github.com/o/r/issues/862" }] });
  assert.equal(ok.status, 200, "@ 过它的议题能改卡");
  const tp = topicOf(await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${id}`));
  assert.equal(tp.card.now, "在改转发");
  assert.equal(tp.links[0]?.url, "https://github.com/o/r/issues/862", "挂上关联");
  assert.equal((await g.req("PATCH", `/topics/${id}`, { status: "dropped" })).status, 403, "不能改状态");
  assert.equal((await g.req("POST", `/topics/${id}/close`, { conclusion: "完" })).status, 403, "不能结");
  assert.equal((await g.req("PATCH", `/topics/${other}`, { now: "串门" })).status, 403, "别的议题不行");
  assert.equal((await g.req("POST", "/topics", { room: G, title: "新的" })).status, 403, "不能开新议题");
});

test("群流议题卡的快照带服务端算的参与者, 不含系统 \"议题\" (#864)", async () => {
  const { t, id } = await world();
  await t.post("我来看", { topic: id });
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${id}`, { now: "在看" });
  const snap = t.cards(id).at(-1)!.data.topic!;
  assert.ok(snap.people?.length, "卡里有参与者");
  assert.ok(!snap.people!.some((p) => p.id.startsWith("system:")), "不含系统来源");
});
