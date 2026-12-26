import assert from "node:assert/strict";
import { test } from "node:test";
import { TOPIC_REF_LOOK_DEFAULT, TOPIC_TAG_NONE, parseTopicPatch, topicFullTitle, topicShortTitle, topicTagOf, type TopicRefs } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #1838 (议题 #25914): 议题主分类 tag 与胶囊短标题; 例子取真实议题标题

test("主分类: 打了用打的, 没打按约定式前缀, 再按标题里的词, 都没有是 未分类", () => {
  assert.equal(topicTagOf("feat(topic): 议题引用聊天里可点击跳转+状态图标").name, "新增");
  assert.equal(topicTagOf("perf(ctx): 命令行等回复移到 VPS 读副本等").name, "改进");
  assert.equal(topicTagOf("refactor(notify): 推送规范化: 执行日志不推给人").name, "改进");
  assert.equal(topicTagOf("fix(web): 群聊与云 Agent 消息单个换行被吞").name, "修复");
  assert.equal(topicTagOf("research: 评审件机制, 先出效果图不实现").name, "调研");
  assert.equal(topicTagOf("约束规章共享沉淀: 群绑定活规章 skill (调研+图例, 待点头实现)").name, "调研");
  assert.equal(topicTagOf("议题引用胶囊优化·悬浮看标题状态").name, "改进");
  assert.deepEqual(topicTagOf("连不上工作区: 取消重开"), { name: TOPIC_TAG_NONE, tone: "muted", auto: true });
  assert.deepEqual(topicTagOf("fix: 随便", "新增"), { name: "新增", tone: "primary", preset: true });
  const own = topicTagOf("x", "文档");
  assert.equal(own.name, "文档");
  assert.equal(own.auto, undefined);
  assert.equal(topicTagOf("y", "文档").tone, own.tone, "自定义分类按名字取色, 同名同色");
});

test("短标题: 去掉类型前缀与末尾括号, 取第一个分隔符前的主题, 最多 16 字; 完整标题只去前缀", () => {
  assert.equal(topicShortTitle("议题引用胶囊优化·悬浮看标题状态·分类Tag自定义·不悬浮加载"), "议题引用胶囊优化");
  assert.equal(topicShortTitle("refactor(notify): 推送规范化: 执行日志不推给人, 推送机器人收成一个 (notice.emit 三档)"), "推送规范化");
  assert.equal(topicShortTitle("perf(ctx): 命令行等回复移到 VPS 读副本等, 不再每次连断主 DO (#23241)"), "命令行等回复移到 VPS 读副本…");
  assert.equal(topicShortTitle("hxoad 推送移出主 Hub: 推送效果都落在主 Hub, 方案待定"), "hxoad 推送移出主 Hub");
  assert.equal(topicShortTitle("API: 不是类型前缀"), "API: 不是类型前缀", "只认约定式类型, 普通冒号不切 (太短不切)");
  assert.equal(topicShortTitle("短"), "短");
  assert.equal(topicFullTitle("feat(topic): 议题引用"), "议题引用");
  assert.equal(TOPIC_REF_LOOK_DEFAULT, "tag");
});

test("改卡: tag 最多 8 字, 空串与 null 是去掉", () => {
  assert.deepEqual(parseTopicPatch({ tag: " 新增 " }), { ok: true, value: { tag: "新增" } });
  assert.deepEqual(parseTopicPatch({ tag: "" }), { ok: true, value: { tag: null } });
  assert.deepEqual(parseTopicPatch({ tag: null }), { ok: true, value: { tag: null } });
  assert.equal(parseTopicPatch({ tag: "一二三四五六七八九" }).ok, false);
  assert.equal(parseTopicPatch({ tag: 3 }).ok, false);
});

test("开议题带 tag, 改卡改 tag 留痕, 按号批量查带回 tag; 去掉后不再返回", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏", tag: "修复" })).id;
  const refs = async () => ((await t.api(ownerWho, "GET", `/api/v1/topic-refs?ids=${id}`)).body as unknown as TopicRefs).refs;
  assert.deepEqual(await refs(), [{ id, room: G, title: "登录页白屏", status: "open", tag: "修复" }]);
  const p = await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${id}`, { tag: "文档" });
  assert.equal(p.status, 200);
  assert.equal((p.body as { topic: { tag?: string } }).topic.tag, "文档");
  const e = await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${id}/edits`);
  assert.ok((e.body as { edits: { field: string; before: unknown; after: unknown }[] }).edits.some((x) => x.field === "tag" && x.before === "修复" && x.after === "文档"));
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${id}`, { tag: "" });
  assert.deepEqual(await refs(), [{ id, room: G, title: "登录页白屏", status: "open" }]);
});
