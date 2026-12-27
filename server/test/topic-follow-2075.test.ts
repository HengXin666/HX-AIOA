import assert from "node:assert/strict";
import { test } from "node:test";
import { MENTION_REASON, ctxMention, type CtxGrantTarget } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";
import { moveBridge } from "../src/ctx/pool";

// #2075 (议题 #28283): 调度复用 (#1251) 把空闲桥接 Agent 改去了别的议题, 在它干过活的议题里 @ 它报 "去议题里 @ 它" 且没送到
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const tick = () => new Promise((r) => setTimeout(r, 30));

async function world() {
  const t = setup();
  const sent: { text: string }[] = [];
  const gateway = { plugin: "test", run: async (x: { text: string; projectId?: string }) => (sent.push(x), { accountId: "acc", projectId: x.projectId ?? "p2", messageId: `m${sent.length}` }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  const open = async (title: string) => topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title })).id;
  const [a, b, c] = [await open("议题分类"), await open("推送头像"), await open("别的事")];
  const g = await t.grant({ kind: "room", channel: G, topic: a });
  t.ctx.store.update({ ...t.ctx.store.grant(g.id)!, kind: "cloud-user", target: TARGET, delivered: 1 });
  assert.equal((await g.req("POST", "/send", { room: G, text: "方案图例在这" })).status, 200, "在议题 a 干过活");
  const grant = () => t.ctx.store.grant(g.id)!;
  const status = async (seq: number) => t.ctx.status({ id: g.id, channel: G, seq });
  return { t, sent, a, b, c, g, grant, status };
}

test("在它干过活的议题里 @ 被调走的空闲桥接 Agent: 跟回这个议题并转给它, 投递状态不再报去议题里 @", async () => {
  const { t, sent, a, b, grant, status } = await world();
  moveBridge(t.core, grant(), G, b);
  const at = await t.post("@安卓开发-小推 自动分类就是填卡时自己填分类", { topic: a, mentions: [ctxMention(grant().id)] });
  await tick();
  assert.equal(sent.length, 1, "转进它的网关对话");
  assert.equal((grant().scope as { topic?: number }).topic, a, "范围跟回议题 a");
  const st = await status(at.seq);
  assert.notEqual(st.state, "failed", st.reason);
});

test("没在那个议题干过活不跟; 在跑别的不跟: 都不送, 原因写明它现在在哪个议题", async () => {
  const { t, sent, a, b, c, g, grant, status } = await world();
  const never = await t.post("@助手 来这边", { topic: c, mentions: [ctxMention(g.id)] });
  await tick();
  assert.equal(sent.length, 0, "议题 c 没发过言, 不抢过来");
  assert.equal((await status(never.seq)).reason, `它现在只在议题#${a}「议题分类」里干活, 去那里 @ 它`);
  moveBridge(t.core, grant(), G, b);
  await g.req("POST", "/send", { room: G, text: "头像在看" });
  await t.post("@助手 回来看分类", { topic: a, mentions: [ctxMention(g.id)] });
  await tick();
  assert.equal(sent.length, 1, "跟回 a, 这一回合还没回调, 在跑");
  const busy = await t.post("@助手 头像呢", { topic: b, mentions: [ctxMention(g.id)] });
  await tick();
  assert.equal(sent.length, 1, "在跑时不被叫回 b");
  assert.equal((grant().scope as { topic?: number }).topic, a);
  const st = await status(busy.seq);
  assert.equal(st.state, "failed");
  assert.match(st.reason ?? "", new RegExp(`议题#${a}`));
});

test("群范围与结议题回群的 Agent 在议题里被 @: 照常触发, 投递状态不报议题", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏" })).id;
  for (const released of [false, true]) {
    const g = await t.grant({ kind: "room", channel: G });
    if (released) t.ctx.store.update({ ...t.ctx.store.grant(g.id)!, released: { topic: id, at: Date.now() } } as never);
    const at = await t.post("@助手 看下", { topic: id, mentions: [ctxMention(g.id)] });
    const p = (await g.req("GET", "/listen?wait=0&cursor=0")).body;
    assert.equal(p.trigger?.seq, at.seq, released ? "回群的照样触发" : "群范围的照样触发");
    const st = await t.ctx.status({ id: g.id, channel: G, seq: at.seq });
    assert.notEqual(st.reason, MENTION_REASON.topic);
    assert.notEqual(st.state, "failed");
  }
});
