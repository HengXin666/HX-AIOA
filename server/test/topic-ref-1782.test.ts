import assert from "node:assert/strict";
import { test } from "node:test";
import { TOPIC_REF_IDS_MAX, topicRefIds, topicRefTitle, topicRefs, type TopicRefs } from "@hx-aioa/protocol";
import { memberWho, ownerWho } from "./chat-core";
import { G, OTHER, STRANGER, setup, topicOf } from "./topic-core";

// #1782: 聊天里 议题#号 的识别规则 (图例两栏每条一例) 与按号批量查; 看不到的群与不存在的号一样不返回

const ids = (s: string) => topicRefs(s).map((h) => h.id);

test("识别: 议题#号 与中间隔一个空格都认, 位置指向原文; 系统文字天然符合", () => {
  assert.deepEqual(ids("议题#24890"), [24890]);
  assert.deepEqual(ids("议题 #24890"), [24890]);
  assert.deepEqual(ids("这个先看议题#24890, 跟议题#24685是一类问题"), [24890, 24685]);
  assert.deepEqual(ids("(这句话在议题 #24890「议题引用可点击跳转」里)"), [24890]);
  assert.deepEqual(topicRefs("看 议题#7 吧"), [{ start: 2, end: 6, id: 7 }]);
  assert.deepEqual(ids("议题#123456789"), [123456789]);
});

test("不认: 光秃 #号, GitHub 号, 下级编号, 0 与前导 0, 版本号与序号, 数字后紧跟字母, 超过 9 位, 两个空格", () => {
  for (const s of ["#24924", "#1782 PR #1615", "议题#24890.3", "议题#24890-2", "议题#0", "议题#0123", "v0.9.58 2. (b) 第 2 点", "议题#24890abc", "议题#24890_x", "议题#1234567890", "议题  #24890", "议题＃24890"])
    assert.deepEqual(ids(s), [], s);
});

test("查询串: 去重, 丢掉非法号, 最多 TOPIC_REF_IDS_MAX 个; 标题超过 14 字省略", () => {
  assert.deepEqual(topicRefIds("3,1,3,x,0,012,-5, 7"), [3, 1, 7]);
  assert.equal(topicRefIds(Array.from({ length: 80 }, (_, i) => i + 1).join(",")).length, TOPIC_REF_IDS_MAX);
  assert.deepEqual(topicRefIds(null), []);
  assert.equal(topicRefTitle("议题引用可点击跳转+状态图标·格式先图例"), "议题引用可点击跳转+状态图标…");
  assert.equal(topicRefTitle("短标题"), "短标题");
});

test("按号批量查: 只给读得到的群里的号与标题状态; 不存在与看不到的群一样不返回", async () => {
  const t = setup();
  const a = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏" })).id;
  const b = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${OTHER}/topics`, { title: "构建慢" })).id;
  await t.api(ownerWho, "POST", `/api/v1/chats/${OTHER}/topics/${b}/close`, { conclusion: "好了" });
  const r = await t.api(ownerWho, "GET", `/api/v1/topic-refs?ids=${a},${b},999999,abc`);
  assert.equal(r.status, 200);
  assert.deepEqual((r.body as unknown as TopicRefs).refs, [
    { id: a, room: G, title: "登录页白屏", status: "open" },
    { id: b, room: OTHER, title: "构建慢", status: "done" },
  ]);
  const out = await t.api(memberWho(STRANGER), "GET", `/api/v1/topic-refs?ids=${a},${b},999999`);
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, { refs: [] }, "看不到的群与不存在的号同样是空, 不露有没有");
  assert.deepEqual((await t.api(ownerWho, "GET", "/api/v1/topic-refs")).body, { refs: [] });
});
