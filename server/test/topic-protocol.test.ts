import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, TOPIC_GAP_MS, parseRepo, parseTopicClose, parseTopicCreate, parseTopicLink, parseTopicPatch, renderCtxPacket, renderTopicCard, topicAnchor, topicApply, topicConclusion, topicOrder, topicRevert, TOPIC_LINKS_MAX, type Topic } from "@hx-aioa/protocol";

// #830: 议题的协议层: 校验, 排序, 锚点默认, 改卡留痕与回退, 结论
const topic = (id: number, status: Topic["status"], last: number): Topic => ({ id, room: "1001", title: `议题${id}`, status, card: { goal: "目标", refs: [] }, links: [], by: "u1", at: 1, last, count: 0, collected: [] });

test("校验: 新建要标题, 外接令牌要 room; 关联只收 http(s) 与已知种类; 改卡至少一项, status 不能直接改成 done", () => {
  assert.equal(parseTopicCreate({ title: " " }).ok, false);
  assert.equal(parseTopicCreate({ title: "登录页白屏" }, true).ok, false, "外接令牌要 room");
  const ok = parseTopicCreate({ room: "1001", title: " 登录页白屏 ", seqs: [5, 3, 5], links: [{ kind: "pr", url: "https://github.com/x/y/pull/1" }] }, true);
  assert.deepEqual(ok.ok && ok.value, { room: "1001", title: "登录页白屏", seqs: [3, 5], links: [{ kind: "pr", url: "https://github.com/x/y/pull/1" }] });
  assert.equal(parseTopicLink({ kind: "pr", url: "javascript:alert(1)" }).ok, false);
  assert.equal(parseTopicLink({ kind: "wiki", url: "https://a.b" }).ok, false);
  assert.equal(parseTopicPatch({}).ok, false);
  assert.equal(parseTopicPatch({ status: "done" }).ok, false, "结议题走 close");
  const p = parseTopicPatch({ now: "  ", story: "来龙去脉" });
  assert.deepEqual(p.ok && p.value, { now: null, story: "来龙去脉" }, "空串是清掉");
  assert.equal(parseTopicClose({ conclusion: "" }).ok, false);
  const c = parseTopicClose({ conclusion: "已修" });
  assert.deepEqual(c.ok && c.value, { conclusion: "已修", status: "done" });
  assert.deepEqual(parseRepo(null), { ok: true, value: "" });
  assert.equal(parseRepo("git@github.com:x/y").ok, false);
});

test("排序: 进行中在前, 按最近动静从新到旧; 默认不列已结与放弃", () => {
  const list = [topic(1, "open", 10), topic(2, "done", 99), topic(3, "open", 30), topic(4, "dropped", 50)];
  assert.deepEqual(topicOrder(list).map((t) => t.id), [3, 1]);
  assert.deepEqual(topicOrder(list, true).map((t) => t.id), [3, 1, 2, 4]);
});

test("锚点: 默认取最近一个超过 5 分钟分隔之后的第一条; 引用了哪条从哪条起; 勾选只收勾的; 议题里的与议题卡不收", () => {
  const t0 = 1_000_000;
  const msgs = [
    { seq: 1, ts: t0 },
    { seq: 2, ts: t0 + TOPIC_GAP_MS + 1 },
    { seq: 3, ts: t0 + TOPIC_GAP_MS + 2, topic: 9 },
    { seq: 4, ts: t0 + TOPIC_GAP_MS + 3, card: true },
    { seq: 5, ts: t0 + TOPIC_GAP_MS + 4 },
  ];
  assert.deepEqual(topicAnchor(msgs), { anchor: 2, seqs: [2, 5] });
  assert.deepEqual(topicAnchor(msgs, { quote: 1 }), { anchor: 1, seqs: [1, 2, 5] });
  assert.deepEqual(topicAnchor(msgs, { anchor: 1, seqs: [1, 5] }), { anchor: 1, seqs: [1, 5] });
  assert.deepEqual(topicAnchor([]), { anchor: 0, seqs: [] });
});

test("改卡: 只记真变了的字段, 回退把那一项改回去并另记一行", () => {
  const t = topic(7, "open", 1);
  const who = { by: "ctx:ctx_a", name: "助手" };
  const a = topicApply(t, { now: "定位中", title: t.title }, who, 100);
  assert.deepEqual(a.edits.map((e) => [e.field, e.before, e.after]), [["now", null, "定位中"]]);
  assert.equal(a.topic.last, 100);
  const r = topicRevert(a.topic, { ...a.edits[0]!, id: 3 }, { by: "u1", name: "小明" }, 200);
  assert.equal(r.topic.card.now, undefined);
  assert.deepEqual(r.edits.map((e) => [e.field, e.after, e.reverted]), [["now", null, 3]]);
});

test("关联上限 200 (#1558): 满 20 项还能挂, 改卡记录只记增删项, 回退按增删反向套", () => {
  const link = (i: number) => ({ kind: "pr" as const, url: `https://github.com/x/y/pull/${i}` });
  const n = (k: number) => Array.from({ length: k }, (_, i) => link(i));
  assert.equal(TOPIC_LINKS_MAX, 200);
  assert.equal(parseTopicPatch({ links: n(21) }).ok, true);
  assert.equal(parseTopicPatch({ links: n(200) }).ok, true);
  assert.equal(parseTopicPatch({ links: n(201) }).ok, false);
  const t = { ...topic(7, "open", 1), links: n(20) };
  const who = { by: "u1", name: "小明" };
  const a = topicApply(t, { links: n(21) }, who, 100);
  assert.equal(a.topic.links.length, 21);
  assert.deepEqual(a.edits.map((e) => [e.field, e.before, e.after]), [["links", [], [link(20)]]]);
  const b = topicApply(a.topic, { links: [...n(21), link(21)] }, who, 110);
  const r = topicRevert(b.topic, { ...a.edits[0]!, id: 4 }, who, 200);
  assert.deepEqual(r.topic.links.map((l) => l.url), [...n(20), link(21)].map((l) => l.url));
  assert.deepEqual(r.edits.map((e) => [e.before, e.after, e.reverted]), [[[link(20)], [], 4]]);
  const old = { id: 5, topic: 7, by: "u1", name: "小明", at: 1, field: "links" as const, before: n(1), after: n(2) };
  assert.deepEqual(topicRevert({ ...t, links: n(2) }, old, who, 300).topic.links, n(1));
});

test("结论与触发包: 结论引用议题根; 触发包头部带 repo 与议题卡, 前文段换名", () => {
  const t = { ...topic(7, "done", 1), card: { goal: "修白屏", now: "已定位", refs: [3] }, links: [{ kind: "issue" as const, url: "https://github.com/x/y/issues/1" }] };
  assert.deepEqual(topicConclusion(t, "SW 缓存"), { title: "议题已结: 议题7", text: "SW 缓存", refs: [7, 3] });
  const card = renderTopicCard(t);
  assert.match(card, /## 议题 #7 \[已结\] 议题7/);
  assert.match(card, /关联 issue: https:\/\/github.com\/x\/y\/issues\/1/);
  const msg = { seq: 9, ts: 1, room: "1001", from: "user:u1", name: "小明", kind: "text" as const, text: "@助手 看下" };
  const text = renderCtxPacket({ trigger: msg, chain: [], context: [{ ...msg, seq: 8, text: "议题里的" }], cursor: 9, topic: t, repo: "https://github.com/x/y" });
  assert.match(text, /^cursor=9 topic=7\nrepo=https:\/\/github.com\/x\/y\n## 议题 #7/);
  assert.match(text, /## 议题前文/);
  assert.doesNotMatch(text, /## 前文/);
});

test("切点登记表: 议题的四个切点都有入参与结果契约和 core: 默认实现", () => {
  for (const id of ["agent.context.compose", "topic.anchor.collect", "topic.conclusion.card", "topic.list.order"] as const) {
    const p = AOP_POINTS[id];
    assert.ok(Object.keys(p.input).length && Object.keys(p.output).length, id);
    assert.match(p.core, /^core:/);
  }
});
