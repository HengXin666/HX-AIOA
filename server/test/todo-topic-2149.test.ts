import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, BOARD_GROUP, parseBoardInput, parseTodoInput } from "@hx-aioa/protocol";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { followTopic, linksTopic, topicFollowCore } from "../src/plugins/todo-topic";
import { OWNER_UID, ownerWho } from "./chat-core";
import { todoL2a } from "./todo-board-l2a";
import { G, OTHER, setup, topicOf } from "./topic-core";

// #2149: 待办关联议题 (topic 字段), 议题结单与评审件点头时关联的待办与看板行跟着改, 外接令牌读本群待办
const LIST = `/api/v1/chats/${G}/topics`;

function world() {
  const t = setup();
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  const host = todoL2a(() => t.core, todos);
  Object.assign(t.core, { kernel: { isEnabled: () => true }, l2a: host.l2a });
  const open = async (title: string, room = G) => topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${room}/topics`, { title, tag: "修复" }));
  return { ...t, todos, svc: host.svc, open };
}

test("协议: 待办与看板输入收 topic, 不是正整数的拒", () => {
  assert.deepEqual(parseTodoInput({ id: "a", topic: 30355 }), { id: "a", topic: 30355 });
  assert.deepEqual(parseTodoInput({ id: "a", topic: null }), { id: "a", topic: null });
  assert.equal(typeof parseTodoInput({ id: "a", topic: "30355" }), "string");
  assert.equal(typeof parseTodoInput({ id: "a", topic: 0 }), "string");
  assert.deepEqual(parseBoardInput({ id: "a", topic: 7 }), { id: "a", topic: 7 });
  assert.equal(AOP_POINTS["topic.settled"].issue, "#2149");
  assert.equal(AOP_POINTS["todo.topic.follow"].run, "server");
});

test("关联规则: topic 字段优先, 没写时认标题里的 议题#N, N 后面跟数字不算", () => {
  const t = (title: string, topic?: number) => ({ id: "x", title, state: "open" as const, prio: 2 as const, created: 1, updated: 1, ...(topic ? { topic } : {}) });
  assert.equal(linksTopic(t("随便", 12), 12), true);
  assert.equal(linksTopic(t("议题#12 修", 13), 12), false);
  assert.equal(linksTopic(t("议题#12 修"), 12), true);
  assert.equal(linksTopic(t("议题#123 修"), 12), false);
});

test("结单: 关联的待办与看板行改已完成并写原因, 别的议题, 已完成, 别的议题与已完成的不动", async () => {
  const w = world();
  const tp = await w.open("待办同步");
  const other = await w.open("别的议题");
  w.todos.upsert(G, [{ id: "a", title: "跟着结", state: "doing", topic: tp.id }, { id: "b", title: "别的", topic: other.id }, { id: "c", title: "早完成", state: "done", topic: tp.id }], Date.now(), OWNER_UID);
  w.todos.upsert(BOARD_GROUP, [{ id: "b.ctx_1.seal", title: `议题#${tp.id} 封死·待结单`, state: "hold", lead: "4B", leadId: "ctx_1" }], Date.now(), OWNER_UID);
  const r = await w.api(ownerWho, "POST", `${LIST}/${tp.id}/close`, { status: "done", conclusion: "修齐了" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const a = w.todos.get(G, "a", OWNER_UID)!;
  assert.equal(a.state, "done");
  assert.match(a.note ?? "", new RegExp(`议题已结单 \\(议题#${tp.id}\\)`));
  assert.equal(w.todos.get(BOARD_GROUP, "b.ctx_1.seal", OWNER_UID)!.state, "done");
  assert.equal(w.todos.get(G, "b", OWNER_UID)!.state, "open");
  assert.equal(w.todos.get(G, "c", OWNER_UID)!.note, undefined);
});

test("放弃议题: 关联未完成的改放弃", async () => {
  const w = world();
  const tp = await w.open("不做了");
  w.todos.upsert(G, [{ id: "a", title: "跟着放弃", topic: tp.id }], Date.now(), OWNER_UID);
  await w.api(ownerWho, "POST", `${LIST}/${tp.id}/close`, { status: "dropped", conclusion: "不做" });
  assert.equal(w.todos.get(G, "a", OWNER_UID)!.state, "dropped");
});

test("点头: 同议题待进行与挂起的改进行中, 进行中与已完成不动, 评审件那行不碰", async () => {
  const w = world();
  const tp = await w.open("评审");
  w.todos.upsert(G, [{ id: "h", title: "等点头", state: "hold", topic: tp.id }, { id: "d", title: "在做", state: "doing", topic: tp.id }], Date.now(), OWNER_UID);
  const titles = await followTopic(w.core, w.svc, { id: tp.id, room: G, title: tp.title }, "approved", OWNER_UID);
  assert.deepEqual(titles, ["等点头"]);
  assert.equal(w.todos.get(G, "h", OWNER_UID)!.state, "doing");
  const items = [{ grp: G, item: { id: "rv", title: "评审件", state: "open" as const, prio: 2 as const, created: 1, updated: 1, topic: tp.id, review: {} as never } }];
  assert.deepEqual((await topicFollowCore({ uid: OWNER_UID, topic: { id: tp.id, room: G, title: "" }, cause: "done", by: OWNER_UID, items, now: 1 })).inputs, []);
});

test("外接令牌读本群待办: 要 read, 看得到群才给, topic 只给关联的, 看不到的群 403", async () => {
  const w = world();
  const tp = await w.open("读待办");
  w.todos.upsert(G, [{ id: "a", title: "本群", topic: tp.id }, { id: "b", title: "无关" }], Date.now(), OWNER_UID);
  w.todos.upsert(OTHER, [{ id: "z", title: "别群" }], Date.now(), OWNER_UID);
  w.todos.upsert(BOARD_GROUP, [{ id: "b.ctx_1.k", title: "看板活", topic: tp.id, lead: "4B", leadId: "ctx_1" }, { id: "b.ctx_1.n", title: "看板别的", lead: "4B", leadId: "ctx_1" }], Date.now(), OWNER_UID);
  const g = await w.grant({ kind: "room", channel: G }, ["read"]);
  const all = await g.req("GET", `/todos?room=${G}`);
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.deepEqual(all.body.todos.map((x: { id: string }) => x.id).sort(), ["a", "b", "b.ctx_1.k"]);
  const one = await g.req("GET", `/todos?topic=${tp.id}`);
  assert.equal(one.body.room, G);
  assert.deepEqual(one.body.todos.map((x: { id: string }) => x.id).sort(), ["a", "b.ctx_1.k"]);
  assert.equal((await g.req("GET", `/todos?room=${OTHER}`)).status, 403);
  assert.equal((await g.req("GET", "/todos")).status, 400);
  const nr = await w.grant({ kind: "room", channel: G }, ["listen"]);
  assert.equal((await nr.req("GET", `/todos?room=${G}`)).status, 403);
});

