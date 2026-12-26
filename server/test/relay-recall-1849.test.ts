import assert from "node:assert/strict";
import { test } from "node:test";
import { type Envelope } from "@hx-aioa/protocol";
import { G1, setup } from "./relay-core";
// #1849: 取到的行里有撤回的 (撤回占了取数名额), 副本按页补时窗口条数对不上 Hub; 这时不给页模型, 副本照旧整份存
test("#1849 议题页与议题范围群尾巴取到撤回行时不给页模型", async () => {
  const t = setup();
  const card = await t.say("u_in", "议题卡");
  const id = card.seq;
  t.core.chats.topics.put({ id, room: G1, status: "open", title: "撤回", card: { goal: "撤回", refs: [] }, links: [], by: "user:u_in", at: 1, last: 1, count: 0, collected: [] });
  const inTopic = (text: string) => t.say("u_b", text, { topic: id } as never);
  await inTopic("一");
  const two = await inTopic("二");
  await inTopic("三");
  await t.core.store.put({ ...two, seq: 0, deleted: { at: Date.now(), seq: two.seq, mode: "recall" } } as Envelope);
  const scoped = await t.grant(["read", "listen", "send"], { kind: "room", channel: G1, topic: id });
  const reads: [string, Awaited<ReturnType<typeof t.grant>>][] = [[`/topics/${id}?limit=3`, await t.grant()], [`/messages?room=${G1}&limit=3`, scoped]];
  for (const [path, g] of reads) {
    const model = await g.get(`${path}&format=json&relay_model=2`);
    // 副本照 limit 补页: 窗口 + 新的一条, 超出 limit 去最早的; 与 Hub 之后的窗口比
    const win: number[] = model.body?.relay?.window.map((w: { seq: number }) => w.seq) ?? [];
    const live = await inTopic("四");
    const after = await g.get(`${path}&format=json&relay_model=2`);
    const hub: number[] | undefined = after.body?.relay?.window.map((w: { seq: number }) => w.seq);
    if (model.body?.relay && hub) assert.deepEqual([...win, live.seq].slice(-3), hub, `${path}: 给了页模型就要补得对`);
    assert.equal(model.body?.relay, undefined, `${path}: 取到撤回行不给页模型`);
    await t.core.store.put({ ...live, seq: 0, deleted: { at: Date.now(), seq: live.seq, mode: "recall" } } as Envelope);
  }
});
