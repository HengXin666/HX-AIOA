import assert from "node:assert/strict";
import { test } from "node:test";
import { bareTopicNums, fixBareTopics, type Envelope } from "@hx-aioa/protocol";
import { botTextMentions } from "../src/bot-mentions";
import { ownerWho } from "./chat-core";
import { G, OTHER, setup, topicOf } from "./topic-core";

// #2104 (议题 #28147 二轮): 机器人正文里光秃 #号 是本群议题的, 落库前改写成 议题#N; 群里只一条, 不靠事后提示重发; 入库, 回合卡, 改消息三路共用

test("fixBareTopics: 只改 isTopic 认的光秃号; 议题#N, PR #, issue #, 仓库#, 网址, 代码, 下级编号不动", () => {
  const all = (s: string) => fixBareTopics(s, () => true);
  assert.deepEqual(all("真在干（#21337小澈、#23965小耦、#21337）"), { text: "真在干（议题#21337小澈、议题#23965小耦、议题#21337）", fixed: [21337, 23965] });
  assert.deepEqual(fixBareTopics("等定: 更新页 #25784, 消息 #999", (n) => n === 25784), { text: "等定: 更新页 议题#25784, 消息 #999", fixed: [25784] });
  for (const s of ["接议题#28147", "(这句话在议题 #28147「标题」里)", "PR #1836 issue #12 Issue#3", "HX-AIOA#1680", "https://x.com/a#123", "`#55` ```\n#56\n```", "#24890.3 #0 #012", "&#123;"])
    assert.deepEqual(all(s), { text: s, fixed: [] }, s);
  assert.deepEqual(bareTopicNums("a #7 b `#8` #7"), [7]);
});

async function world() {
  const t = setup();
  const mine = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "更新页设计图" })).id;
  const other = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${OTHER}/topics`, { title: "别群的" })).id;
  const g = await t.grant({ kind: "room", channel: G });
  t.core.pipeline.core = () => t.core;
  return { t, mine, other, g };
}
const textOf = (ev: Envelope | null) => (ev?.kind === "event" ? (ev.data.summary ?? ev.data.title) : "");

test("ctx send: 写光秃本群议题号, 入库就是 议题#N, 群里只多一条; 回包 fixed; 别群议题与非议题号不动", async () => {
  const { t, mine, other, g } = await world();
  const before = (await t.core.store.latest(100)).length;
  const r = await g.req("POST", "/send", { room: G, text: `等定: 更新页设计图 #${mine}, 别群 #${other}, 消息 #999999` });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.fixed, [mine]);
  assert.equal(textOf(await t.core.store.bySeq(r.body.seq as number)), `等定: 更新页设计图 议题#${mine}, 别群 #${other}, 消息 #999999`);
  assert.equal((await t.core.store.latest(100)).length, before + 1, "只落一条, 不重发");
  const ok = await g.req("POST", "/send", { room: G, text: `更新页设计图 议题#${mine}` });
  assert.equal(ok.body.fixed, undefined);
});

test("改消息: 机器人改成光秃议题号, 存的是 议题#N; 人发的不动", async () => {
  const { t, mine, g } = await world();
  const s = await g.req("POST", "/send", { room: G, text: "收到" });
  const e = await g.req("PUT", `/events/seq/${s.body.seq}/edit`, { text: `做完了 #${mine}` });
  assert.equal(e.status, 200, JSON.stringify(e.body));
  assert.equal(textOf(await t.core.store.bySeq(s.body.seq as number)), `做完了 议题#${mine}`);
  const human = { kind: "event", id: "h1", ts: 1, channel: G, source: { id: "user:u1", name: "主人", type: "user" }, data: { title: `人写的 #${mine}` } } as unknown as Envelope;
  assert.equal(await botTextMentions(t.core, human), human);
});

test("回合卡: card.parts 与 segs 的正文段同样改写 (桥接云 Agent 走这条); 插件可原样放行", async () => {
  const { t, mine } = await world();
  const AGENT = { id: "ctx:k1", name: "4B-Muse之王", type: "agent" };
  const card = { state: "done", parts: [{ type: "markdown", text: `在干 #${mine}小澈` }], segs: [{ id: "s1", role: "assistant", parts: [{ type: "markdown", text: `等定 #${mine}` }] }] };
  const ev = { kind: "event", id: "e1", ts: 1, channel: G, source: AGENT, data: { title: `在干 #${mine}小澈`, severity: "normal", card } } as unknown as Envelope;
  const out = await botTextMentions(t.core, ev);
  const c = out.kind === "event" ? out.data.card! : null;
  assert.equal(textOf(out), `在干 议题#${mine}小澈`);
  assert.equal((c!.parts[0] as { text: string }).text, `在干 议题#${mine}小澈`);
  assert.equal((c!.segs![0]!.parts[0] as { text: string }).text, `等定 议题#${mine}`);
  const pass = { run: async (x: { text: string }) => ({ text: x.text, fixed: [] }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "topic.ref.fix" ? [pass] : []), publish() {} } });
  assert.equal(textOf(await botTextMentions(t.core, ev)), `在干 #${mine}小澈`);
});
