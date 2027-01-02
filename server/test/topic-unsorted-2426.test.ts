import assert from "node:assert/strict";
import { test } from "node:test";
import { TOPIC_UNSORTED_MAX, unsortedListCore, type CtxGrant, type TopicList } from "@hx-aioa/protocol";
import { unsortedOf } from "../src/converge/unsorted";
import { ownerWho } from "./chat-core";
import { G, OTHER, T0, setup } from "./topic-core";

// #2426 遗留 (未归类视图): 没挂议题的派活 (桥接令牌, 整群范围, 没过期) 列进群议题列表的 unsorted; 议题范围, 别的群, 过期, 影子行, 没接网关的不列; 只读不开议题
const HOUR = 3_600_000;
const TARGET = { gateway: "gw1", agentId: "codex" };
const g = (id: string, over: Partial<CtxGrant> = {}): CtxGrant =>
  ({ id, name: `活 ${id}`, uid: "u_owner", kind: "local", scope: { kind: "room", channel: G }, perms: ["read", "send"], triggers: ["mention"], prefix: "x", created: T0, expires: T0 + 24 * HOUR, target: TARGET, ...over }) as CtxGrant;
const clock = (at: number) => `t${(at - T0) / HOUR}`;

test("core: 只列本群整群范围, 接了网关, 没过期, 不是影子的; 新的在前; 状态句分已接入 / 待报到", () => {
  const grants = [
    g("a", { created: T0 + HOUR, joined: true }),
    g("b", { created: T0 + 2 * HOUR }),
    g("topic", { scope: { kind: "room", channel: G, topic: 7 } }),
    g("other", { scope: { kind: "room", channel: OTHER } }),
    g("old", { expires: T0 }),
    g("shadow", { shadowOf: "a" }),
    g("plain", { target: undefined }),
    g("null", { target: null }),
  ];
  const { items } = unsortedListCore({ room: G, now: T0 + 3 * HOUR - 1, grants }, clock);
  assert.deepEqual(items, [
    { gid: "b", name: "活 b", at: T0 + 2 * HOUR, line: "待报到 · t2 派" },
    { gid: "a", name: "活 a", at: T0 + HOUR, line: "已接入 · t1 派" },
  ]);
});

test("core: 最多列 TOPIC_UNSORTED_MAX 条, 同时刻按 id 稳定排; 默认时钟按上海时区写 月/日 时:分", () => {
  const many = Array.from({ length: TOPIC_UNSORTED_MAX + 5 }, (_, i) => g(`g${String(i).padStart(3, "0")}`, { created: T0 + (i % 3) }));
  const { items } = unsortedListCore({ room: G, now: T0, grants: many });
  assert.equal(items.length, TOPIC_UNSORTED_MAX);
  assert.ok(items.every((x, i) => i === 0 || items[i - 1]!.at > x.at || (items[i - 1]!.at === x.at && items[i - 1]!.gid < x.gid)));
  const one = unsortedListCore({ room: G, now: 0, grants: [g("z", { created: Date.UTC(2027, 0, 1, 11, 30) })] }).items[0]!;
  assert.equal(one.line, "待报到 · 01/01 19:30 派");
});

test("议题列表带 unsorted: 群路径 GET topics 列出本群没挂议题的派活, 议题范围的不列, 不开议题", async () => {
  const t = setup();
  const now = Date.now();
  const issue = (name: string, scope: CtxGrant["scope"]) => t.ctx.store.issue("u_owner", { kind: "local", name, scope, perms: ["read", "send"], ttlMs: 86_400_000, target: TARGET }, now);
  await issue("整群派活", { kind: "room", channel: G });
  await issue("议题里的", { kind: "room", channel: G, topic: 3 });
  await issue("别的群", { kind: "room", channel: OTHER });
  await t.ctx.store.issue("u_owner", { kind: "local", name: "没接网关", scope: { kind: "room", channel: G }, perms: ["read"], ttlMs: 86_400_000 }, now);
  const r = await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const list = r.body as unknown as TopicList;
  assert.deepEqual(list.unsorted?.map((x) => [x.name, x.line.startsWith("待报到 · ")]), [["整群派活", true]]);
  assert.deepEqual(list.topics, [], "没自动开未归类议题");
  const none = await t.api(ownerWho, "GET", `/api/v1/chats/${OTHER}/topics`);
  assert.deepEqual((none.body as unknown as TopicList).unsorted?.map((x) => x.name), ["别的群"]);
});

test("没有令牌库 (精简 core) 或一条都没有: 不带字段; 切点出错不挡议题列表", () => {
  assert.deepEqual(unsortedOf({} as never, G, "u_owner"), {});
  assert.deepEqual(unsortedOf({ ctx: { store: { live: () => [] } }, l2a: { aspects: () => [] } } as never, G, "u_owner"), {});
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    assert.deepEqual(unsortedOf({ ctx: { store: { live: () => { throw new Error("boom"); } } } } as never, G, "u_owner"), {});
  } finally {
    console.warn = warn;
  }
});
