import assert from "node:assert/strict";
import { test } from "node:test";
import {
  childOfBoardRow,
  convergeInventory,
  convergeInventoryLine,
  gateOfReview,
  migrateDomainCore,
  needMeCollectCore,
  needMeHidden,
  needMeTriageWith,
  parseNeedMeTriage,
  parseTopicChild,
  repoSourceLine,
  topicChildWriteCore,
  topicGateSetCore,
  turnAttachCore,
  CODE_SITE_TEXT,
  TOPIC_UNSORTED_TITLE,
  type ChatPlace,
  type Domain,
  type NeedMeItem,
  type TodoItem,
  type TopicChild,
} from "@hx-aioa/protocol";
import { linksTopicId } from "../src/converge/match";

// #2426 L7: 议题成唯一进度真源; 子项, 关卡, 需要我, 迁移清单, 回合挂议题
const T0 = 1_767_000_000_000;
const row = (over: Partial<TodoItem> & Pick<TodoItem, "id" | "title">): TodoItem => ({ state: "open", prio: 2, created: T0, updated: T0, ...over });

test("子项: 解析默认待进行, after 去掉自己; 写入按 id 合并, after 指向不存在或成环都拒", () => {
  const p = parseTopicChild({ id: "a", title: " 协议 ", after: ["a", "b", "b"] });
  assert.deepEqual(p, { ok: true, value: { id: "a", title: "协议", state: "open", after: ["b"] } });
  assert.equal(parseTopicChild({ id: "a b", title: "x" }).ok, false);
  assert.equal(parseTopicChild({ id: "a", title: "x", state: "dropped" }).ok, false);
  const cur: TopicChild[] = [{ id: "a", title: "协议", state: "done" }];
  const ok = topicChildWriteCore({ children: cur, inputs: [{ id: "b", title: "服务端", state: "doing", after: ["a"] }] });
  assert.equal(ok.deny, undefined);
  assert.deepEqual(ok.children.map((c) => c.id), ["a", "b"]);
  assert.match(topicChildWriteCore({ children: cur, inputs: [{ id: "b", title: "x", state: "open", after: ["zz"] }] }).deny ?? "", /不存在的 zz/);
  const loop = topicChildWriteCore({ children: cur, inputs: [{ id: "b", title: "x", state: "open", after: ["c"] }, { id: "c", title: "y", state: "open", after: ["b"] }] });
  assert.match(loop.deny ?? "", /成环/);
  assert.deepEqual(loop.children, cur);
});

test("关卡: 只有主人能点头或要改, 只有待评审能走; 要改后可重提, 点头后不能退回", () => {
  const sub = topicGateSetCore({ next: "pending", main: false, by: "agent", now: T0 });
  assert.deepEqual(sub.gate, { kind: "review", state: "pending" });
  assert.match(topicGateSetCore({ gate: sub.gate, next: "approved", main: false, by: "agent", now: T0 }).deny ?? "", /主人本人/);
  const ok = topicGateSetCore({ gate: sub.gate, next: "approved", main: true, by: "主人", now: T0 + 1 });
  assert.deepEqual(ok.gate, { kind: "review", state: "approved", by: "主人", at: T0 + 1 });
  assert.ok(topicGateSetCore({ gate: ok.gate, next: "pending", main: true, by: "主人", now: T0 }).deny);
  const ch = topicGateSetCore({ gate: sub.gate, next: "changes", main: true, by: "主人", now: T0 }).gate;
  assert.equal(topicGateSetCore({ gate: ch, next: "pending", main: false, by: "agent", now: T0 }).gate?.state, "pending");
});

test("回填: 评审件保留点头人与时间; 看板行的全行 id 换成活 id, 放弃按已完成", () => {
  const g = gateOfReview({ st: "approved", log: [{ at: T0, by: "a", call: "submit", to: "pending", ver: 1 }, { at: T0 + 5, by: "主人", call: "approve", to: "approved", ver: 1 }] });
  assert.deepEqual(g, { kind: "review", state: "approved", by: "主人", at: T0 + 5 });
  assert.deepEqual(gateOfReview({ st: "draft", log: [] }), { kind: "review", state: "pending" });
  const a = row({ id: "b.k1.i1", title: "协议", leadId: "k1", state: "done" });
  const b = row({ id: "b.k1.i2", title: "两端", leadId: "k1", after: ["b.k1.i1"], parent: "b.k1.i1", who: "Hark", issue: 7 });
  const rows = new Map([a, b].map((t) => [t.id, t] as const));
  assert.deepEqual(childOfBoardRow(b, rows), { id: "i2", title: "两端", state: "open", after: ["i1"], who: "Hark", issue: 7 });
  assert.equal(childOfBoardRow(row({ id: "x", title: "买菜" }), rows), null);
  assert.equal(childOfBoardRow(row({ id: "b.k1.i3", title: "撤", leadId: "k1", state: "dropped" }), rows)?.state, "done");
});

test("需要我: 同 id 留最新, 按 关卡 → 任务 → 提问 → 事件 → @我; done 藏到有新动静, later 藏到 until", () => {
  const items: NeedMeItem[] = [
    { id: "m:g1", kind: "mention", title: "群1 @我", at: T0 + 9 },
    { id: "e:1", kind: "event", title: "告警", at: T0 + 2 },
    { id: "t:1", kind: "task", title: "要不要合", at: T0 + 1 },
    { id: "t:1", kind: "task", title: "要不要合 (新)", at: T0 + 3 },
    { id: "g:5", kind: "gate", title: "议题 5 待评审", at: T0 },
  ];
  const all = needMeCollectCore({ items, triage: {}, now: T0 + 10 }).items;
  assert.deepEqual(all.map((i) => i.id), ["g:5", "t:1", "e:1", "m:g1"]);
  assert.equal(all[1]!.title, "要不要合 (新)");
  let tri = needMeTriageWith({}, "e:1", "done", T0 + 5);
  tri = needMeTriageWith(tri, "g:5", "later", T0 + 5, 60_000);
  const left = needMeCollectCore({ items, triage: tri, now: T0 + 10 }).items.map((i) => i.id);
  assert.deepEqual(left, ["t:1", "m:g1"]);
  assert.equal(needMeHidden({ id: "e:1", at: T0 + 6 }, tri, T0 + 10), false, "处理后有新动静再出现");
  assert.equal(needMeHidden({ id: "g:5", at: T0 }, tri, T0 + 5 + 60_001), false, "稍后到期再出现");
});

test("分诊表经设置存服务端: 只收合法项, 超上限留最新", () => {
  assert.equal(parseNeedMeTriage({ "e:1": { act: "nope", at: T0 } }).ok, false);
  assert.equal(parseNeedMeTriage([]).ok, false);
  const many = Object.fromEntries(Array.from({ length: 310 }, (_, i) => [`e:${i}`, { act: "done", at: T0 + i }]));
  const r = parseNeedMeTriage(many);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(Object.keys(r.value).length, 300);
    assert.equal(r.value["e:0"], undefined);
    assert.ok(r.value["e:309"]);
  }
});

test("迁移清单: 域 群 星标 提醒目标 看板行 (能匹配议题的) 评审件, 一句话与 issue 验收同格式", () => {
  const domains: Domain[] = [{ id: "d1", project: "j:1", name: "前端", ord: 0 }, { id: "d2", project: "j:1", name: "后端", ord: 1 }];
  const places: ChatPlace[] = [{ channel: "c1", project: "j:1", domain: "d1", ord: 0 }, { channel: "c2", project: "j:1", domain: "d2", ord: 1 }, { channel: "c3", project: "j:1", ord: 2 }];
  const todos = [
    row({ id: "b.k.i1", title: "议题#12 协议", leadId: "k" }),
    row({ id: "b.k.i2", title: "两端", leadId: "k", topic: 13 }),
    row({ id: "b.k.i3", title: "议题#999 不在", leadId: "k" }),
    row({ id: "rv-9", title: "评审", review: { st: "approved", lv: 2, ver: 1, art: [], opts: [], from: [], log: [] } }),
    row({ id: "buy", title: "买菜" }),
  ];
  const exists = (id: number) => id === 12 || id === 13;
  const v = convergeInventory({ domains, places, stars: [{ k: "domain", id: "d1" }, { k: "chat", id: "c1" }], notifyTargets: ["d:d2"], todos, topicOf: (t) => linksTopicId(t, exists) });
  assert.equal(convergeInventoryLine(v), "域 2 个, 群 2 个, 星标 1 个, 提醒目标 1 个, 看板行 3 条 (能匹配议题 2 条), 评审件 1 条");
  assert.equal(linksTopicId({ title: "议题#120 x" }, (id) => id === 12), null, "议题#12 不认 议题#120");
  const plan = migrateDomainCore({ mode: "project", domains, places }).moves;
  assert.deepEqual(plan[0], { domain: "d1", mode: "project", project: "new:d1", name: "前端", chats: ["c1"] });
  assert.equal(migrateDomainCore({ mode: "tag", domains, places }).moves[1]?.tag, "后端");
});

test("回合挂议题: 带了用带的, 没带挂本群未归类, 没有未归类就新开", () => {
  assert.deepEqual(turnAttachCore({ topic: 3, unsorted: 9 }), { topic: 3 });
  assert.deepEqual(turnAttachCore({ unsorted: 9 }), { topic: 9 });
  assert.deepEqual(turnAttachCore({}), { open: TOPIC_UNSORTED_TITLE });
});

test("hxoa 工作区改名代码位置: 仓库来源一句两端同", () => {
  assert.equal(CODE_SITE_TEXT, "代码位置");
  assert.equal(repoSourceLine({ url: "https://github.com/a/b", from: "hxoa", ws: "b", level: "project" }), "来自代码位置 b (项目)");
});

test("PATCH settings 的 needMeTriage: 一端处理掉写进服务端设置, 另一端读到同一份就不再显示", async () => {
  const { Config } = await import("../src/config");
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) } as unknown as DurableObjectStorage;
  const cfg = new Config(storage);
  assert.match(String(await cfg.patchSettings({ needMeTriage: { "e:1": { act: "x", at: T0 } } })), /^needMeTriage: /);
  const web = needMeTriageWith({}, "t:1", "done", T0 + 1);
  const saved = await cfg.patchSettings({ needMeTriage: web });
  assert.ok(typeof saved !== "string");
  const other = new Config(storage);
  const r = parseNeedMeTriage((await other.settings()).needMeTriage);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(needMeCollectCore({ items: [{ id: "t:1", kind: "task", title: "要不要合", at: T0 }], triage: r.value, now: T0 + 2 }).items, []);
});
