import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type Envelope, type Topic, type TopicEdit, type TopicList } from "@hx-aioa/protocol";
import { cursorOf, pendingOf } from "../src/agent-cursor";
import { deleteGroup } from "../src/api-chat-delete";
import { packetOf } from "../src/ctx/service";
import { CtxReader } from "../src/ctx/view";
import { OWNER_UID, memberWho, ownerWho } from "./chat-core";
import { G, MIN, OTHER, STRANGER, T0, setup, topicOf } from "./topic-core";

// #830: 议题的服务端: 开议题收消息, 列表排序, 改卡留痕与回退, 结议题发结论, 看不到群的拿不到, 议题里 @ 的触发包只给议题上下文

test("开议题: 默认起点在 5 分钟分隔之后, 勾掉的闲聊不收; 收走的原消息留在群流, 群流只有一张议题卡", async () => {
  const t = setup();
  await t.post("昨天的事", { ts: T0 });
  const a = await t.post("登录页白屏了", { ts: T0 + 10 * MIN });
  const bbq = await t.post("晚上烧烤吗", { ts: T0 + 11 * MIN });
  const b = await t.post("看着像 SW 缓存", { ts: T0 + 12 * MIN });
  const anchor = await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topic-anchor`);
  assert.deepEqual(anchor.body, { anchor: a.seq, seqs: [a.seq, bbq.seq, b.seq] });
  const r = await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏", anchor: a.seq, seqs: [a.seq, b.seq] });
  assert.equal(r.status, 200);
  const tp = topicOf(r);
  assert.deepEqual([tp.status, tp.collected, tp.count, tp.card.goal], ["open", [a.seq, b.seq], 2, "登录页白屏"]);
  assert.ok(t.store.bySeq(a.seq), "原消息不删");
  const cards = t.cards(tp.id);
  assert.equal(cards.length, 1, "群流里只占一张卡");
  assert.equal(cards[0]!.seq, tp.id, "卡带上议题后原地更新 (#1567), seq 不换, 就是议题 id");
  const page = await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${tp.id}`);
  assert.deepEqual((page.body.messages as Envelope[]).map((e) => e.seq), [a.seq, b.seq]);
});

test("列表: 进行中在前按最近动静排, 已结默认不列只给个数; 发进议题的消息算动静", async () => {
  const t = setup();
  const ids: number[] = [];
  for (const title of ["甲", "乙", "丙"]) ids.push(topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title })).id);
  await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${ids[1]}/close`, { conclusion: "完了" });
  await t.post("甲的新进展", { topic: ids[0], ts: Date.now() + MIN });
  const r = (await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`)).body as unknown as TopicList;
  assert.deepEqual([r.topics.map((x) => x.id), r.hidden], [[ids[0], ids[2]], 1]);
  assert.equal(r.topics[0]!.count, 1);
  const all = (await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics?all=1`)).body as unknown as TopicList;
  assert.deepEqual(all.topics.map((x) => x.id), [ids[0], ids[2], ids[1]]);
});

test("参与者: 开议题的人在前, 收进来的与发进来的发送者按第一次出现排; 超过上限给 peopleMore", async () => {
  const t = setup();
  const who = (n: number) => ({ id: `user:u${n}`, name: `人${n}`, type: "user", by: `u${n}` });
  const a = await t.post("收进来的", { ts: T0, from: who(1) });
  const b = await t.post("也收进来", { ts: T0 + MIN, from: who(2) });
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏", anchor: a.seq, seqs: [a.seq, b.seq] })).id;
  await t.post("议题里", { topic: id, from: who(2) });
  await t.post("Agent 说", { topic: id, from: { id: "ctx:ctx_x", name: "Codex", type: "ctx" } });
  const page = topicOf(await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${id}`));
  assert.deepEqual(page.people, [{ id: OWNER_UID, name: page.people![0]!.name }, { id: "u1", name: "人1" }, { id: "u2", name: "人2" }, { id: "ctx:ctx_x", name: "Codex", agent: true }]);
  assert.equal(page.peopleMore, undefined);
  assert.equal(page.count, 4);
  assert.equal(page.mine, undefined, "人用接口不给 mine");
  for (let i = 3; i < 16; i++) await t.post(`第 ${i} 位`, { topic: id, from: who(i) });
  const list = (await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`)).body as unknown as TopicList;
  const tp = list.topics.find((x) => x.id === id)!;
  assert.equal(tp.people!.length, 12);
  assert.equal(tp.peopleMore, 5, "共 17 位, 列 12 个");
  assert.equal(t.chats.topics.get(id)!.people, undefined, "参与者不落库");
});

test("mine: 议题里有消息 @ 了这个令牌, 它读列表和议题都带 mine; 别的令牌没有", async () => {
  const t = setup();
  const me = await t.grant({ kind: "room", channel: G });
  const other = await t.grant({ kind: "room", channel: G });
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "派活" })).id;
  const plain = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "没派" })).id;
  await t.post("@助手 你来", { topic: id, mentions: [ctxMention(me.id)] });
  await t.post("闲聊", { topic: plain });
  const mine = (await me.req("GET", `/topics?room=${G}`)).body.topics as Topic[];
  assert.deepEqual(mine.map((x) => [x.id, x.mine ?? false]).sort(), [[id, true], [plain, false]].sort());
  assert.equal(((await me.req("GET", `/topics/${id}`)).body.topic as Topic).mine, true);
  const theirs = (await other.req("GET", `/topics?room=${G}`)).body.topics as Topic[];
  assert.ok(theirs.every((x) => x.mine === undefined));
});

test("改卡留痕与回退: 每次改一项一行, 回退改回并另记一行; 群流的卡原地更新", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "发版前回归" })).id;
  const p = await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${id}`, { now: "跑完冒烟", links: [{ kind: "pr", url: "https://github.com/x/y/pull/9" }] });
  assert.deepEqual((p.body.edits as TopicEdit[]).map((e) => e.field), ["now", "links"]);
  const now = (p.body.edits as TopicEdit[])[0]!;
  const r = await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${id}/edits/${now.id}/revert`);
  assert.equal(topicOf(r).card.now, undefined);
  assert.equal(topicOf(r).links.length, 1, "只回退那一项");
  const edits = (await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${id}/edits`)).body.edits as TopicEdit[];
  assert.deepEqual(edits.map((e) => [e.field, e.reverted ?? 0]), [["now", 0], ["links", 0], ["now", now.id]]);
  const cards = t.cards(id);
  assert.equal(cards.length, 1);
  assert.equal(cards[0]!.kind === "event" && cards[0]!.data.topic?.links.length, 1);
});

test("结议题: 状态与结论进卡, 结论作为新消息回到群流 (不在议题里), 卡变结论卡; 再结 409", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" })).id;
  await t.post("议题里", { topic: id, from: { id: "user:u2", name: "人2", type: "user", by: "u2" } });
  const r = await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${id}/close`, { conclusion: "SW 缓存了旧 index.html" });
  const tp = topicOf(r);
  assert.deepEqual([tp.status, tp.card.conclusion, tp.closedBy], ["done", "SW 缓存了旧 index.html", r.body.conclusion]);
  const end = t.store.bySeq(r.body.conclusion as number)!;
  assert.equal(end.topic, undefined, "结论在群流");
  assert.equal(end.kind === "event" && end.data.topic?.id, id);
  assert.match(end.kind === "event" ? (end.data.summary ?? "") : "", /SW 缓存/);
  const snap = end.kind === "event" ? end.data.topic : undefined;
  assert.deepEqual([snap?.count, snap?.people?.length], [tp.count, tp.people?.length], "结论消息的快照带现算的条数与参与者 (#1086, 不再 0 条)");
  assert.equal(tp.count, 1);
  const card = t.cards(id).find((e) => e.seq !== end.seq)!;
  assert.equal(card.kind === "event" && card.data.topic?.status, "done");
  assert.equal((await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${id}/close`, { conclusion: "再结" })).status, 409);
});

test("可见性: 看不到群的人与范围外的令牌拿不到议题, 只读令牌不能改", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "机密" })).id;
  const out = memberWho(STRANGER);
  assert.equal((await t.api(out, "GET", `/api/v1/chats/${G}/topics`)).status, 403);
  assert.equal((await t.api(out, "GET", `/api/v1/chats/${G}/topics/${id}`)).status, 403);
  assert.equal((await t.api(out, "PATCH", `/api/v1/chats/${G}/topics/${id}`, { now: "x" })).status, 403);
  assert.equal((await t.api(ownerWho, "GET", `/api/v1/chats/${OTHER}/topics/${id}`)).status, 404, "议题不在这个群");
  const far = await t.grant({ kind: "room", channel: OTHER });
  assert.equal((await far.req("GET", `/topics?room=${G}`)).status, 403);
  assert.equal((await far.req("GET", `/topics/${id}`)).status, 404);
  assert.equal((await far.req("PATCH", `/topics/${id}`, { now: "x" })).status, 404);
  const ro = await t.grant({ kind: "room", channel: G }, ["read"]);
  assert.equal((await ro.req("GET", `/topics/${id}`)).status, 200);
  assert.equal((await ro.req("PATCH", `/topics/${id}`, { now: "x" })).status, 403);
  const rw = await t.grant({ kind: "room", channel: G });
  const p = await rw.req("PATCH", `/topics/${id}`, { now: "Agent 改的" });
  assert.equal(p.body.edits[0].by, `ctx:${rw.id}`);
});

test("触发包: 议题里 @ 只给议题卡与议题内消息, 群流 @ 给群流前文 (不含议题里的); 回帖默认进触发所在议题", async () => {
  const t = setup();
  t.chats.patchChat(G, { repo: "https://github.com/x/y" });
  const g = await t.grant({ kind: "room", channel: G });
  await t.post("烧烤吃什么");
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" })).id;
  const inside = await t.post("控制台报错 404", { topic: id });
  const at = await t.post("@助手 看下", { topic: id, mentions: [ctxMention(g.id)] });
  const rd = new CtxReader(t.core, t.ctx.store.grant(g.id)!);
  const p = await packetOf(rd, at, false);
  assert.equal(p.topic?.id, id);
  assert.equal(p.repo, "https://github.com/x/y");
  assert.deepEqual(p.context.map((m) => m.seq), [inside.seq], "不给群流闲聊");
  const plain = await t.post("@助手 群里问", { mentions: [ctxMention(g.id)] });
  const q = await packetOf(rd, plain, false);
  assert.equal(q.topic, undefined);
  assert.ok(q.context.some((m) => m.text === "烧烤吃什么"));
  assert.ok(!q.context.some((m) => m.seq === inside.seq), "议题里的不算群流前文");
  t.ctx.delivered(t.ctx.store.grant(g.id)!, at);
  const sent = await g.req("POST", "/send", { room: G, text: "原因是 SW 缓存", cause: at.seq });
  assert.equal(t.store.bySeq(sent.body.seq)!.topic, id);
  const other = await g.req("POST", "/send", { room: G, text: "指定议题", topic: 999_999 });
  assert.equal(other.status, 400);
});

test("群流读不含议题里的消息: ctx read, 搜索, 引用前后文, 群流 @ 的触发包, 巡群 pending 与游标都只走群流; 议题卡与结论照给", async () => {
  const t = setup();
  t.chats.replaceChat({ channel: G, title: `群${G}`, updated: 1, agents: [{ keyId: "k1", sourceId: "agent:k1", name: "巡群", reads: [G], created: 1, handled: 0 }] });
  const g = await t.grant({ kind: "room", channel: G });
  const before = await t.post("群里 甲");
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" })).id;
  const inside: Envelope[] = [];
  for (let i = 0; i < 40; i++) inside.push(await t.post(`议题里 ${i}`, { topic: id }));
  const end = (await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${id}/close`, { conclusion: "好了" })).body.conclusion as number;
  const after = await t.post("群里 乙");
  const hidden = new Set(inside.map((e) => e.seq));
  const leaks = (seqs: number[]) => seqs.filter((s) => hidden.has(s));

  const read = (await g.req("GET", `/messages?room=${G}`)).body.messages as { seq: number }[];
  const seqs = read.map((m) => m.seq);
  assert.deepEqual(leaks(seqs), [], "ctx read 不含议题里的");
  assert.ok(seqs.includes(before.seq) && seqs.includes(after.seq) && seqs.includes(end), "群消息与结论照给");
  assert.ok(t.cards(id).some((c) => seqs.includes(c.seq)), "议题卡照给");

  const found = (await g.req("GET", `/search?q=${encodeURIComponent("议题里")}`)).body.messages as { seq: number }[];
  assert.deepEqual(found, [], "搜索默认不含议题里的");
  const around = (await g.req("GET", `/thread/${after.seq}?around=50`)).body.around as { seq: number }[];
  assert.deepEqual(leaks(around.map((m) => m.seq)), []);
  assert.ok(around.some((m) => m.seq === before.seq), "议题消息再多也不挤掉群流前文");

  const at = await t.post("@助手 群里问", { mentions: [ctxMention(g.id)] });
  const p = await packetOf(new CtxReader(t.core, t.ctx.store.grant(g.id)!), at, false);
  assert.deepEqual(leaks(p.context.map((m) => m.seq)), []);
  assert.ok(p.context.some((m) => m.seq === before.seq), "前文条数不被议题消息占掉");

  const agent = t.chats.chat(G)!.agents![0]!;
  const pending = (await pendingOf(t.core, G, await cursorOf(t.core, G, agent))).map((e) => e.seq);
  assert.deepEqual(leaks(pending), [], "巡群不拿议题里的");
  assert.deepEqual(pending, [before.seq, after.seq, at.seq]);
});

test("删群与清空带走议题与改卡记录", async () => {
  const t = setup();
  Object.assign(t.core, { plugins: { list: () => [] }, l2a: { aspects: () => [], publish() {} }, files: { dropGroup: async () => {} } });
  const keep = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${OTHER}/topics`, { title: "别的群" })).id;
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "要删的" })).id;
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${id}`, { now: "进行中" });
  assert.equal(t.chats.topics.edits(id).length, 1);
  await deleteGroup(t.core, G);
  assert.equal(t.chats.topics.get(id), null);
  assert.deepEqual(t.chats.topics.edits(id), []);
  assert.deepEqual(t.chats.topics.list(G), []);
  assert.ok(t.chats.topics.get(keep), "别的群的议题不动");
  const old = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${OTHER}/topics`, { title: "清空点之后的" })).id;
  t.chats.topics.dropRoom(OTHER, old);
  assert.equal(t.chats.topics.get(keep), null, "清空点之前开的删掉");
  assert.ok(t.chats.topics.get(old), "清空点之后开的留着");
});
