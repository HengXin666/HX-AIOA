import assert from "node:assert/strict";
import { test } from "node:test";
import { type CtxFilter, type Envelope } from "@hx-aioa/protocol";
import { editMessage } from "../src/edit";
import { G1, setup } from "./relay-core";
import { OWNER_UID } from "./chat-core";

// #1794: 改卡 / 改消息推 room+seq, 副本原来把窗口里引用它或有合并转发的页也作废 (群尾巴 dirty_room 的大头);
// 令牌没有过滤规则时引用摘要是消息里的快照, 原消息改了这一页不变, 页模型带 snap, 副本只在窗口里有那条时才作废
test("#1794 没过滤规则的页模型带 snap, 引用的原消息改了页不变", async () => {
  const t = setup();
  const src = await t.say(OWNER_UID, "原话");
  for (let i = 0; i < 3; i++) await t.say("u_b", `闲聊 ${i}`);
  await t.say("u_b", "回复原话", { reply: { seq: src.seq, id: src.id, src: `user:${OWNER_UID}`, text: "原话" } } as Partial<Envelope>);
  const g = await t.grant();
  const page = `/messages?room=${G1}&limit=3`;
  const model = await g.get(`${page}&format=json&relay_model=2`);
  assert.equal(model.body.relay.snap, true);
  assert.ok(!model.body.relay.window.some((w: { seq: number }) => w.seq === src.seq), "原消息不在窗口, 只是被引用");
  const before = (await g.get(page)).text;
  await editMessage(t.core, { owner: true }, src.seq, { text: "改过的原话" });
  assert.equal((await g.get(page)).text, before, "引用摘要是快照, 原消息改了页不变");
});

test("#1794 有过滤规则的令牌不带 snap (引用摘要读时按原消息重算)", async () => {
  const t = setup();
  await t.say("u_in", "一句");
  const filter: CtxFilter = { id: "f1", name: "屏蔽", v: 1, rules: [{ when: { text: "工资" }, do: "mask" }] };
  const g = await t.grant(undefined, undefined, "u_in", filter);
  const model = await g.get(`/messages?room=${G1}&limit=3&format=json&relay_model=2`);
  assert.ok(model.body.relay, "有页模型");
  assert.equal(model.body.relay.snap, undefined);
});
