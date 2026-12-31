import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_GROUP, TODO_PLUGIN, type CtxDispatchBridgeReq, type CtxPerm, type TodoReview, type Topic } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { attachBridge, attachTurn, boardToChildren, reviewToGate } from "../src/converge/write";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import type { ChainAspect } from "../src/aop/run";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #2426 验收 3 (补缺口 #2495): 看板写入转写议题子项, 评审件流转写议题关卡, 派活带议题过 turn.attach; 一个议题行里读得到子项与关卡
const G1 = "1001";
const G2 = "1002";
const T0 = 1_767_000_000_000;
const topic = (id: number, room = G1, over: Partial<Topic> = {}): Topic => ({ id, room, title: `议题 ${id}`, status: "open", card: { goal: "g", refs: [] }, links: [], by: OWNER_UID, at: T0, last: T0, count: 0, collected: [], ...over });

function setup() {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: { aspects: () => [], get: () => ({ todos }), publish: () => undefined },
  });
  for (const id of [900, 901]) t.core.chats.topics.put(topic(id));
  t.core.chats.topics.put(topic(902, G2));
  const grant = (name: string, perms: CtxPerm[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name, scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
  const board = async (token: string, items: unknown[]) => {
    const url = new URL(`${BASE}/api/v1/ctx/board`);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ items }) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  const children = (id: number) => t.core.chats.topics.get(id)?.children;
  return { ...t, todos, grant, board, children };
}

test("看板写入: 挂议题的行转写成议题子项 (活 id, 状态, 谁, issue, 同议题的 after), 没挂议题的不动", async () => {
  const t = setup();
  const a = await t.grant("小澪");
  const w = await t.board(a.token, [
    { id: "p1", title: "协议", state: "doing", who: "子 Agent", topic: 900, issue: 2426 },
    { id: "s1", title: "服务端", after: ["p1"], topic: 900 },
    { id: "x1", title: "没挂议题的活" },
  ]);
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.deepEqual(t.children(900), [
    { id: "p1", title: "协议", state: "doing", who: "子 Agent", issue: 2426 },
    { id: "s1", title: "服务端", state: "open", after: ["p1"] },
  ]);
  assert.equal(t.children(901), undefined);
  // 再写一次只改状态: 子项跟着改, 看板仍是真写入方
  await t.board(a.token, [{ id: "p1", state: "needs_verify" }]);
  assert.equal(t.children(900)?.find((c) => c.id === "p1")?.state, "needs_verify");
  assert.equal(t.todos.list(BOARD_GROUP).find((r) => r.id === `b.${a.grant.id}.p1`)?.state, "needs_verify");
});

test("看板写入: 标题里写 议题#N 也认; 换议题时从原议题摘掉, 指到别的议题的前置不进子项", async () => {
  const t = setup();
  const a = await t.grant("小澪");
  await t.board(a.token, [{ id: "a1", title: "接线 议题#901" }, { id: "b1", title: "单测", topic: 900 }]);
  assert.deepEqual(t.children(901)?.map((c) => c.id), ["a1"]);
  const w = await t.board(a.token, [{ id: "b1", after: ["a1"] }]);
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.deepEqual(t.children(900), [{ id: "b1", title: "单测", state: "open" }], "a1 在议题 901, 900 里画不出这条前置");
  await t.board(a.token, [{ id: "a1", topic: 900 }]);
  assert.deepEqual(t.children(901), [], "换到 900 后从 901 摘掉");
  assert.deepEqual(t.children(900)?.map((c) => c.id).sort(), ["a1", "b1"]);
});

test("别的看板写入方也转写: 议题结单跟随把挂在议题上的看板行改完成, 子项跟着完成", async () => {
  const t = setup();
  const { followTopic } = await import("../src/plugins/todo-topic");
  const a = await t.grant("小澪");
  await t.board(a.token, [{ id: "p1", title: "协议", state: "doing", topic: 900 }, { id: "s1", title: "服务端", topic: 900 }]);
  const moved = await followTopic(t.core, { todos: t.todos } as never, { id: 900, room: G1, title: "议题 900" }, "done", "Heng_Xin", T0);
  assert.deepEqual(moved.sort(), ["协议", "服务端"]);
  assert.deepEqual(t.children(900)?.map((c) => [c.id, c.state]), [["p1", "done"], ["s1", "done"]]);
});

test("看板转写: 议题不在不写, 切点拒了只记日志不挡 (成环)", () => {
  const t = setup();
  const row = (id: string, after: string[] = []) => ({ id: `b.g1.${id}`, title: id, state: "open" as const, prio: 2, created: T0, updated: T0, leadId: "g1", topic: 900, after });
  const rows = [row("m", ["n"]), row("n", ["m"])];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const warn = console.warn;
  const said: unknown[] = [];
  console.warn = (...a: unknown[]) => void said.push(a);
  try {
    assert.deepEqual(boardToChildren(t.core, "ctx:g1", rows, byId, new Map()), []);
  } finally {
    console.warn = warn;
  }
  assert.match(String((said[0] as unknown[])[1]), /成环/);
  assert.equal(t.children(900), undefined);
  assert.deepEqual(boardToChildren(t.core, "ctx:g1", [{ ...row("z"), topic: 777 }], byId, new Map()), []);
});

const review = (st: TodoReview["st"], log: TodoReview["log"] = []): TodoReview => ({ st, lv: 2, ver: 1, art: [], opts: [], from: [], log });

test("评审件 → 议题关卡: 待出图记待评审, 主人点头记已点头带人与时间, 驳回记要改; Agent 点不了头", () => {
  const t = setup();
  const g = (id: number) => t.core.chats.topics.get(id)?.gate;
  assert.deepEqual(reviewToGate(t.core, { topic: 900, review: review("draft") }, "Heng_Xin", false, T0), { kind: "review", state: "pending" });
  assert.deepEqual(g(900), { kind: "review", state: "pending" });
  assert.equal(reviewToGate(t.core, { topic: 900, review: review("approved") }, "小澪", false, T0 + 1), null, "点头只归主人本人");
  assert.equal(g(900)?.state, "pending");
  assert.deepEqual(reviewToGate(t.core, { topic: 900, review: review("approved") }, "Heng_Xin", true, T0 + 2), { kind: "review", state: "approved", by: "Heng_Xin", at: T0 + 2 });
  assert.deepEqual(g(900), { kind: "review", state: "approved", by: "Heng_Xin", at: T0 + 2 });
  // 本功能上线前登记的评审件 (议题还没关卡) 直接被驳回: 先补待评审再走到要改
  assert.deepEqual(reviewToGate(t.core, { topic: 901, review: review("rejected") }, "Heng_Xin", true, T0 + 3), { kind: "review", state: "changes", by: "Heng_Xin", at: T0 + 3 });
  // 没挂议题或议题不在: 不写
  assert.equal(reviewToGate(t.core, { review: review("pending") }, "Heng_Xin", true, T0), null);
  assert.equal(reviewToGate(t.core, { topic: 777, review: review("pending") }, "Heng_Xin", true, T0), null);
});

test("评审件流转 (move) 经待办插件写议题关卡: 提交待评审, 主人点头", async () => {
  const t = setup();
  const { move } = await import("../src/plugins/todo-review");
  const todos = t.todos;
  const svc = { todos, remind: { kick: () => undefined }, ctx: { notify: async () => undefined, unnotify: async () => true } } as never;
  Object.assign(t.core, { sockets: { toAllClients: () => undefined, clients: () => [] }, shares: { list: () => [] }, toAccount: () => undefined });
  const made = todos.upsert(G1, [{ id: "rv-1", title: "效果图", topic: 900 }], T0, OWNER_UID);
  assert.notEqual(typeof made, "string");
  const set = todos.setReview(G1, "rv-1", review("draft"), {}, OWNER_UID, T0);
  assert.notEqual(typeof set, "string");
  const item = () => todos.get(G1, "rv-1", OWNER_UID)!;
  const art = "https://raw.githubusercontent.com/HengXin666/hxoa-assets/abc/a.png|实截";
  await move(svc, t.core, OWNER_UID, G1, item(), "submit", { art: [{ url: art.split("|")[0]!, real: true }], link: "https://github.com/HengXin666/HX-AIOA/issues/2426", opts: ["点头"], owner: "小澪" }, "小澪", false, T0 + 1);
  assert.equal(t.core.chats.topics.get(900)?.gate?.state, "pending");
  await move(svc, t.core, OWNER_UID, G1, item(), "approve", {}, "Heng_Xin", true, T0 + 2);
  assert.deepEqual(t.core.chats.topics.get(900)?.gate, { kind: "review", state: "approved", by: "Heng_Xin", at: T0 + 2 });
});

test("派活挂议题: 带议题原样过 turn.attach; 插件改挂到本群议题才认 (取消重开的旧范围跟着换), 别的群的照原议题; 没带议题不自动开未归类", () => {
  const t = setup();
  const req: CtxDispatchBridgeReq = { gateway: "gw", agentId: "a1", room: G1, topic: 900, name: "小澪", scope: { kind: "room", channel: G1, topic: 900 } };
  assert.equal(attachBridge(t.core, "ctx:g1", req), req);
  assert.equal(attachTurn(t.core, G1, "ctx:g1", undefined), undefined);
  const to = (topic: number): ChainAspect => ({ plugin: "x.attach", run: () => ({ topic }) });
  const host = (a: ChainAspect) => Object.assign(t.core as Core, { l2a: { ...t.core.l2a, aspects: (p: string) => (p === "turn.attach" ? [a] : []) } });
  host(to(901));
  assert.deepEqual(attachBridge(t.core, "ctx:g1", req), { ...req, topic: 901, scope: { kind: "room", channel: G1, topic: 901 } });
  host(to(902));
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    assert.equal(attachBridge(t.core, "ctx:g1", req).topic, 900, "902 在别的群");
  } finally {
    console.warn = warn;
  }
});
