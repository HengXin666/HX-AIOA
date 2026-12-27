import assert from "node:assert/strict";
import { test } from "node:test";
import type { TopicEdit } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #1583: 改卡只写议题这一行 (改卡记录并进 edits 列); 状态没变不碰 topic_room 索引; 老库逐条记录照读, id 接着编; 本段太大整段归档
function topicWrites(sql: SqlStorage) {
  const qs: string[] = [];
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*(INSERT INTO|UPDATE|DELETE FROM) topic(_edit|_log)?\s/i.test(q)) qs.push(q.replace(/\s+/g, " ").slice(0, 60));
      return raw(q, ...b);
    },
  });
  return qs;
}

const path = (id: number, tail = "") => `/api/v1/chats/${G}/topics/${id}${tail}`;
const editsOf = async (t: ReturnType<typeof setup>, id: number) => (await t.api(ownerWho, "GET", path(id, "/edits"))).body.edits as TopicEdit[];

test("改卡改了两个字段也只写议题一行, 不再逐条插 topic_edit; 改卡记录照查, 照回退", async () => {
  const t = setup();
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" }));
  const qs = topicWrites(t.sql);
  const p = await t.api(ownerWho, "PATCH", path(tp.id), { now: "查日志", goal: "不白屏" });
  assert.deepEqual(qs, ["UPDATE topic SET body = ?, edits = ?, card = ?, hc = ? WHERE"], "状态没变: 一条 UPDATE, 不 SET status; 第一次有卡 SET hc (#1989)");
  const made = p.body.edits as TopicEdit[];
  assert.deepEqual(made.map((e) => [e.id, e.field]), [[1, "goal"], [2, "now"]]);
  await t.api(ownerWho, "POST", path(tp.id, `/edits/${made[1]!.id}/revert`));
  const all = await editsOf(t, tp.id);
  assert.deepEqual(all.map((e) => [e.id, e.field, e.reverted ?? 0]), [[1, "goal", 0], [2, "now", 0], [3, "now", 2]]);
  assert.equal(t.chats.topics.get(tp.id)?.card.now ?? "", "");
  assert.equal(t.cards(tp.id).length, 1, "群流里的议题卡照样原地更新");
  qs.length = 0;
  await t.api(ownerWho, "PATCH", path(tp.id), { now: "再查" });
  assert.deepEqual(qs, ["UPDATE topic SET body = ?, edits = ?, card = ? WHERE id = ?"], "已有卡再改: 不 SET hc, 不动 topic_hc 索引 (#1989)");
});

test("改状态时才 SET status (放弃再重开), 列表跟着变", async () => {
  const t = setup();
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" }));
  const qs = topicWrites(t.sql);
  await t.api(ownerWho, "PATCH", path(tp.id), { status: "dropped" });
  assert.deepEqual(qs, ["UPDATE topic SET status = ?, body = ?, edits = ?, card = ?, "], "第一次有卡顺带 SET hc (#1989)");
  assert.equal(((await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`)).body.topics as unknown[]).length, 0);
  await t.api(ownerWho, "PATCH", path(tp.id), { status: "open" });
  assert.equal(((await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`)).body.topics as unknown[]).length, 1);
});

test("老库: topic 表补 edits 列, 逐条的 topic_edit 照读照回退, 新记录 id 接在后面, 删群一起带走", async () => {
  const t = setup();
  t.sql.exec("CREATE TABLE topic (id INTEGER PRIMARY KEY, room TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL)");
  t.sql.exec("CREATE INDEX topic_room ON topic (room, status)");
  t.sql.exec("CREATE TABLE topic_edit (id INTEGER PRIMARY KEY AUTOINCREMENT, topic INTEGER NOT NULL, body TEXT NOT NULL)");
  const id = 7;
  const topic = { id, room: G, title: "旧", status: "open", card: { goal: "旧", now: "第二版", refs: [] }, links: [], by: "user:u_owner", at: 1, last: 1, count: 0, collected: [] };
  t.sql.exec("INSERT INTO topic VALUES (?, ?, 'open', ?)", id, G, JSON.stringify(topic));
  t.sql.exec("INSERT INTO topic_edit (id, topic, body) VALUES (40, ?, ?)", id, JSON.stringify({ topic: id, by: "user:u_owner", name: "主人", at: 1, field: "now", before: null, after: "第一版" }));
  t.sql.exec("INSERT INTO topic_edit (id, topic, body) VALUES (41, ?, ?)", id, JSON.stringify({ topic: id, by: "user:u_owner", name: "主人", at: 2, field: "now", before: "第一版", after: "第二版" }));
  const p = await t.api(ownerWho, "PATCH", path(id), { title: "新" });
  assert.deepEqual((p.body.edits as TopicEdit[]).map((e) => e.id), [42]);
  await t.api(ownerWho, "POST", path(id, "/edits/41/revert"));
  assert.deepEqual((await editsOf(t, id)).map((e) => [e.id, e.field]), [[40, "now"], [41, "now"], [42, "title"], [43, "now"]]);
  assert.equal(t.chats.topics.get(id)?.card.now, "第一版");
  t.chats.topics.dropRoom(G);
  assert.equal(t.sql.exec("SELECT COUNT(*) AS n FROM topic_edit").one().n, 0);
  assert.deepEqual(t.chats.topics.edits(id), []);
});

test("本段超过上限整段归档进 topic_log, 记录不丢不乱序, 删群一起带走", async () => {
  const t = setup();
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "长" }));
  const big = (i: number) => `${i}`.padEnd(3900, "长");
  for (let i = 0; i < 40; i++) await t.api(ownerWho, "PATCH", path(tp.id), { story: big(i) });
  const parts = t.sql.exec("SELECT COUNT(*) AS n FROM topic_log WHERE topic = ?", tp.id).one().n as number;
  assert.ok(parts >= 1, "至少归档一段");
  const all = await editsOf(t, tp.id);
  assert.deepEqual(all.map((e) => e.id), Array.from({ length: 40 }, (_, i) => i + 1));
  assert.equal(all.at(-1)!.after, big(39));
  t.chats.topics.dropRoom(G);
  assert.equal(t.sql.exec("SELECT COUNT(*) AS n FROM topic_log").one().n, 0);
});
