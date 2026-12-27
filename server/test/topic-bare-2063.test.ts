import assert from "node:assert/strict";
import { test } from "node:test";
import { bareTopicNums } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, OTHER, setup, topicOf } from "./topic-core";

// #2063 (议题 #28147): 调度汇报写光秃 #号 指议题, 两端画不成胶囊; 发消息时回包带上 "这是本群议题" 的号, 命令行提示改写 议题#N, 不拦不改正文

test("候选: 光秃 #号 认, 议题#N / PR #N / issue #N / 仓库#N / 网址 / 代码 / 下级编号不认, 去重", () => {
  assert.deepEqual(bareTopicNums("真在干7路（#21337小澈、#23965小耦、#21337）"), [21337, 23965]);
  assert.deepEqual(bareTopicNums("等定: 更新页设计图 #25784, 总群#28473"), [25784, 28473]);
  for (const s of ["接议题#28147", "(这句话在议题 #28147「标题」里)", "PR #1836 issue #12 Issue#3", "HX-AIOA#1680", "https://x.com/a#123", "`#55` ```\n#56\n```", "#24890.3 #0 #012", "&#123;"])
    assert.deepEqual(bareTopicNums(s), [], s);
});

test("回包: 只带本群议题的光秃号; 别群议题, 不是议题的号, 写对的 议题#N 都不带", async () => {
  const t = setup();
  const mine = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "更新页设计图" })).id;
  const other = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${OTHER}/topics`, { title: "别群的" })).id;
  const g = await t.grant({ kind: "room", channel: G });
  const bad = await g.req("POST", "/send", { room: G, text: `等定: 更新页设计图 #${mine}, 别群 #${other}, 消息 #999999` });
  assert.equal(bad.status, 200);
  assert.deepEqual(bad.body.bare, [mine]);
  const ok = await g.req("POST", "/send", { room: G, text: `等定: 更新页设计图 议题#${mine}` });
  assert.equal(ok.body.bare, undefined);
  const ev = await t.core.store.bySeq(bad.body.seq as number);
  assert.ok(JSON.stringify(ev).includes(`更新页设计图 #${mine}`), "正文原样落库, 不改写");
});

test("切点 topic.ref.lint: 插件可清空提示", async () => {
  const t = setup();
  const mine = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "x" })).id;
  const g = await t.grant({ kind: "room", channel: G });
  const mute = { run: (_x: unknown, _next: unknown) => ({ bare: [] }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "topic.ref.lint" ? [mute] : []), publish() {} } });
  const r = await g.req("POST", "/send", { room: G, text: `#${mine}` });
  assert.equal(r.status, 200);
  assert.equal(r.body.bare, undefined);
});
