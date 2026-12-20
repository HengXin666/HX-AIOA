import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, ctxSourceId, type CtxChatBots, type Topic } from "@hx-aioa/protocol";
import { CTX_MENTION_ROUTES } from "../src/ctx/mention";
import { call, ownerWho } from "./chat-core";
import { G, OTHER, setup, topicOf } from "./topic-core";

// #844: 议题范围的外接令牌只是这个议题的成员: 读不到群流与别的议题, 只在议题里被 @ 时触发, 回复进议题, 议题卡参与者有它
async function world() {
  const t = setup();
  const open = async (title: string, room = G) => topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${room}/topics`, { title })).id;
  const stream = await t.post("群里闲聊 烧烤");
  const id = await open("登录页白屏");
  const other = await open("别的事");
  const mine = await t.post("议题里 控制台 404", { topic: id });
  const theirs = await t.post("别的议题 发版", { topic: other });
  const g = await t.grant({ kind: "room", channel: G, topic: id });
  return { t, id, other, stream, mine, theirs, g };
}

test("读: ctx read 给它议题里的, 不给群流与别的议题; 搜索与议题列表同样只有它的议题; 别的议题与开新议题都拒", async () => {
  const { t, id, other, stream, mine, theirs, g } = await world();
  const read = ((await g.req("GET", `/messages?room=${G}`)).body.messages as { seq: number }[]).map((m) => m.seq);
  assert.ok(read.includes(mine.seq), "读到议题里的");
  assert.ok(!read.includes(stream.seq) && !read.includes(theirs.seq), "读不到群流与别的议题");
  const found = ((await g.req("GET", `/search?q=${encodeURIComponent("烧烤")}`)).body.messages as unknown[]).length;
  assert.equal(found, 0, "搜不到群流");
  const hit = (await g.req("GET", `/search?q=404`)).body.messages as { seq: number }[];
  assert.deepEqual(hit.map((m) => m.seq), [mine.seq], "搜得到议题里的");
  assert.equal((await g.req("GET", `/thread/${stream.seq}`)).status, 404, "群流的引用链当不存在");
  const list = (await g.req("GET", `/topics?room=${G}`)).body.topics as Topic[];
  assert.deepEqual(list.map((x) => x.id), [id], "议题列表只有它的");
  assert.equal((await g.req("GET", `/topics/${id}`)).status, 200);
  assert.equal((await g.req("GET", `/topics/${other}`)).status, 404, "别的议题当不存在");
  assert.equal((await g.req("PATCH", `/topics/${other}`, { now: "改" })).status, 404);
  assert.equal((await g.req("POST", "/topics", { room: G, title: "新的" })).status, 403, "不能开新议题");
  assert.equal((await g.req("GET", `/messages?room=${OTHER}`)).status, 403, "别的群照旧读不到");
  assert.equal(t.chats.topics.list(G).length, 2);
});

test("触发: 只有议题里 @ 它才送到; 群流与别的议题里 @ 它不触发, 投递状态说去议题里 @", async () => {
  const { t, id, other, g } = await world();
  const listen = () => g.req("GET", `/listen?wait=0&cursor=0`);
  await t.post("@助手 群里叫你", { mentions: [ctxMention(g.id)] });
  await t.post("@助手 别的议题叫你", { topic: other, mentions: [ctxMention(g.id)] });
  assert.equal((await listen()).body.idle, true, "群流与别的议题的 @ 不触发");
  const at = await t.post("@助手 看下白屏", { topic: id, mentions: [ctxMention(g.id)] });
  const p = (await listen()).body;
  assert.equal(p.trigger?.seq, at.seq, "议题里的 @ 触发");
  assert.equal(p.topic?.id, id, "触发包带议题卡");
  const plain = await t.post("@助手 群里再叫", { mentions: [ctxMention(g.id)] });
  const st = await t.ctx.status({ id: g.id, channel: G, seq: plain.seq });
  assert.equal(st.state, "failed");
  assert.match(st.reason ?? "", /议题/);
});

test("发: 不写议题进它的议题; 写别的议题拒收; 议题卡参与者与本群在读名单带上它", async () => {
  const { t, id, other, g } = await world();
  const sent = await g.req("POST", "/send", { room: G, text: "我来看" });
  assert.equal(sent.status, 200);
  assert.equal(t.store.bySeq(sent.body.seq)!.topic, id, "默认进它的议题");
  assert.equal((await g.req("POST", "/send", { room: G, text: "串门", topic: other })).status, 403);
  const tp = topicOf(await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${other}`));
  assert.ok(!tp.people?.some((p) => p.id === ctxSourceId(g.id)), "别的议题没有它");
  const fresh = await t.grant({ kind: "room", channel: G, topic: other });
  const people = topicOf(await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${other}`)).people ?? [];
  assert.ok(people.some((p) => p.id === ctxSourceId(fresh.id) && p.agent), "没发言也列进参与者");
  Object.assign(t.core.config, { settings: async () => ({}) });
  const bots = (await call(t.core, CTX_MENTION_ROUTES, ownerWho, "GET", `/api/v1/chats/${G}/ctx`)).body as CtxChatBots;
  assert.equal(bots.bots.find((b) => b.id === ctxMention(g.id))?.topic, id, "在读名单写明它在哪个议题");
});
