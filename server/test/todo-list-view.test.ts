import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { anchoredNodes, checkPluginView, ITEM_TYPES, pluginChannel, slotChatPath, TODO_ITEM_LEGACY, TODO_LIST_LIMIT, TODO_PLUGIN, TODO_VIEWS, todoItemHref, todoItemOf, todoItemOfHref, todoPageHref, type PluginView, type TodoInput, type ViewFlowNode, type ViewNode } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";
import { memSql } from "./sql";

// #1311: 精简列表 (Web TodoCompact / 安卓 TodoCompact), 重点待办卡 (安卓 TodoFocus), 消息下挂的待办 (Web TodoChips / 安卓 TodoChips)
// 原来两端各写一份, 现在待办插件出界面, 挂 space.panel / overview.card / chat.message
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { actList, chipsChannel, groupOf, renderChips, renderFocus, renderList } = await import("../src/plugins/todo-list-view");
const { actFlow, renderFlow } = await import("../src/plugins/todo-flow");

const ME = "u_me";
const CH = pluginChannel(TODO_PLUGIN);
const DEV = "g-dev";
const NOW = Date.UTC(2026, 11, 25, 2, 0);
const HOUR = 3_600_000;
const NAMES: Record<string, string> = { [CH]: "点子待办", [DEV]: "开发群" };
const names = (g: string) => NAMES[g];
const FX_URL = new URL("../../protocol/fixtures/plugin-view/todo-list.json", import.meta.url);

function setup() {
  const sql = memSql();
  const todos = new TodoStore(sql, new PDataStore(sql), () => ME, (fn) => fn());
  const svc = { todos, remind: { kick: () => undefined } } as never;
  const core = { users: { ownerId: () => ME, get: () => null }, sockets: { toAllClients: () => undefined, clients: () => [] }, shares: { list: () => [] }, l2a: { publish: () => undefined }, toAccount: () => undefined };
  const ctx = { core: () => core, shared: () => [], access: () => "owner" } as never;
  let n = 0;
  const put = (input: TodoInput, grp = CH) => assert.equal(typeof todos.upsert(grp, [input], NOW - 40 * HOUR + n++ * HOUR, ME), "object");
  return { svc, ctx, put, todos };
}

function sample(put: ReturnType<typeof setup>["put"]) {
  put({ id: "a", title: "待办插件迁 views", area: "开发", repo: "HengXin666/HX-AIOA", issue: 1311, state: "doing", star: true, src: 42 });
  put({ id: "b", title: "精简列表改挂插槽", area: "开发", parent: "a", due: NOW + 5 * HOUR, prio: 1, src: 42 });
  put({ id: "c", title: "两端删手写", area: "开发", parent: "a", after: ["b"], src: 42 });
  put({ id: "d", title: "交电费", area: "生活", due: NOW - 2 * HOUR, every: { unit: "month", n: 1, tz: 480 }, src: 57 });
  put({ id: "e", title: "买猫粮", area: "生活", prio: 3 });
  put({ id: "f", title: "已经做完的", area: "生活", state: "done" });
  put({ id: "g", title: "别的群的待办", area: "工作", src: 42 }, DEV);
}

const flowsIn = (nodes: ViewNode[]): ViewFlowNode[] => nodes.flatMap((n) => (n.t === "flow" ? [n] : n.t === "tabs" ? n.items.flatMap((p) => flowsIn(p.nodes)) : n.t === "section" ? flowsIn(n.nodes) : []));

test("旧 todo 组件退役: 精简列表界面用 legacy 接管存量工作台, 组件类型表里不再有 todo", () => {
  assert.ok(!(ITEM_TYPES as readonly string[]).includes(TODO_ITEM_LEGACY));
  assert.equal(TODO_VIEWS.find((v) => "legacy" in v && v.legacy === TODO_ITEM_LEGACY)?.id, `${TODO_PLUGIN}.list`);
});

test("精简列表: 只列没完成的, 截止近的在前, 按分区分页, 父子挂在一起, 底部进看板", () => {
  const { svc, put } = setup();
  sample(put);
  const v = renderList(svc, ME, NOW);
  expectView(v, { slot: "space.panel" });
  const tabs = v.nodes[0] as Extract<ViewNode, { t: "tabs" }>;
  assert.equal(tabs.t, "tabs");
  assert.deepEqual(tabs.items.map((p) => [p.title, p.badge]), [["全部", undefined], ["生活", "2"], ["开发", "3"], ["工作", "1"]]);
  const all = flowsIn(tabs.items[0]!.nodes)[0]!;
  assert.equal(all.items.some((i) => i.title === "已经做完的"), false);
  // 重点与逾期在前; 上级 a 后面紧跟子项 b, c
  assert.deepEqual(all.items.map((i) => i.id), [`${CH}:a`, `${CH}:b`, `${CH}:c`, `${CH}:d`, `${DEV}:g`, `${CH}:e`]);
  assert.match(all.items[3]!.meta ?? "", /逾期/);
  assert.equal(all.check?.call, "check");
  assert.equal(all.open?.call, "open");
  const tail = v.nodes.at(-1)!;
  assert.deepEqual(tail, { t: "link", label: "打开看板 (6)", url: todoPageHref() });
  assert.equal(v.refresh?.data, true);
});

test("精简列表: 只有一个分区时不分页; 超过条数写还有几条; 一条都没有时说清", () => {
  const { svc, put } = setup();
  for (let i = 0; i < TODO_LIST_LIMIT + 2; i++) put({ id: `t${i}`, title: `第 ${i} 件`, area: "生活" });
  const v = renderList(svc, ME, NOW);
  expectView(v, { slot: "space.panel" });
  assert.equal(v.nodes[0]!.t, "flow");
  assert.equal((v.nodes[0] as ViewFlowNode).items.length, TODO_LIST_LIMIT);
  assert.deepEqual(v.nodes[1], { t: "text", text: "还有 2 条, 打开看板看全部", tone: "muted", size: "s" });
  const empty = renderList(setup().svc, ME, NOW);
  expectView(empty, { slot: "space.panel" });
  assert.equal((empty.nodes[0] as ViewFlowNode).empty, "没有未完成的待办");
});

test("精简列表: 次行末尾写群名 (同原来的 showGroup); 群名取群标题, 没起名写群 id, 不认识的群不写", () => {
  const { svc, put } = setup();
  sample(put);
  const all = flowsIn((renderList(svc, ME, NOW, names).nodes[0] as Extract<ViewNode, { t: "tabs" }>).items[0]!.nodes)[0]!;
  assert.match(all.items.find((i) => i.id === `${DEV}:g`)!.meta ?? "", / · 开发群$/);
  assert.match(all.items.find((i) => i.id === `${CH}:e`)!.meta ?? "", /点子待办$/);
  const chats = { chat: (g: string) => (g === CH ? { channel: CH, title: "待办" } : g === DEV ? { channel: DEV } : null) };
  const g = groupOf({ core: () => ({ chats }) } as never);
  assert.deepEqual([g(CH), g(DEV), g("nope")], ["待办", DEV, undefined]);
});

test("详情地址读回: 只认待办详情页, 别的站内地址返回 null", () => {
  const ref = { channel: DEV, id: "g", fresh: true, area: "开发" };
  assert.deepEqual(todoItemOfHref(todoItemHref(ref)), ref);
  assert.equal(todoItemOfHref(todoPageHref()), null);
  assert.equal(todoItemOfHref("#/c/g-dev/12"), null);
});

test("重点待办卡: 星标, 急, 24 小时内与已逾期; 每条常显完成; 合总览卡片的子集", () => {
  const { svc, put } = setup();
  sample(put);
  const v = renderFocus(svc, ME, NOW);
  expectView(v, { slot: "overview.card" });
  const list = v.nodes[0] as Extract<ViewNode, { t: "list" }>;
  assert.deepEqual(list.rows.map((r) => r.id), [`${CH}:d`, `${CH}:b`, `${CH}:a`]);
  assert.equal(list.rows[0]!.tone, "danger");
  assert.ok(list.rows.every((r) => r.pin && r.actions?.[0]?.call === "check" && r.actions[0].args?.id === r.id));
  assert.deepEqual(list.rows[2]!.badges?.map((b) => b.text), ["进行中", "重点"]);
});

test("消息下挂的待办: 每条消息一段 (anchor = seq), 只看本群, 父项来自同一条时子项挂在下面", () => {
  const { svc, put } = setup();
  sample(put);
  const at = { slot: "chat.message" as const, ctx: { path: slotChatPath(CH) } };
  assert.equal(chipsChannel(at), CH);
  const v = renderChips(svc, ME, at, NOW);
  expectView(v, { slot: "chat.message" });
  const by = anchoredNodes(v);
  assert.deepEqual([...by.keys()], ["42", "57"]);
  assert.deepEqual((by.get("42")![0] as ViewFlowNode).items.map((i) => i.id), [`${CH}:a`, `${CH}:b`, `${CH}:c`]);
  assert.deepEqual((by.get("57")![0] as ViewFlowNode).items.map((i) => i.title), ["交电费"]);
  assert.deepEqual(renderChips(svc, ME, { slot: "chat.message", ctx: {} }, NOW).nodes, []);
  assert.deepEqual(checkPluginView({ v: 1, nodes: [{ t: "section", anchor: "", nodes: [] }] }).length, 1);
});

test("动作: 勾选完成与重新打开写进待办, 周期待办排到下一期; 点行回详情地址", async () => {
  const { svc, ctx, put, todos } = setup();
  sample(put);
  const redraw = () => renderList(svc, ME, NOW);
  const done = actList(svc, ME, "check", { id: `${CH}:e` }, ctx, redraw, NOW);
  assert.equal(done.toast, "已完成\u2018买猫粮\u2019");
  assert.equal(todos.list(CH, ME).find((t) => t.id === "e")!.state, "done");
  assert.equal(actList(svc, ME, "check", { id: `${CH}:e` }, ctx, redraw, NOW).toast, "已重新打开\u2018买猫粮\u2019");
  const roll = actList(svc, ME, "check", { id: `${CH}:d` }, ctx, redraw, NOW);
  assert.match(roll.toast!, /^已排到下一期 2027-01-25/);
  const go = actList(svc, ME, "open", { id: `${DEV}:g` }, ctx, redraw, NOW).go!;
  assert.ok(go.startsWith(todoPageHref() + "/"));
  assert.deepEqual(todoItemOf(go.slice(todoPageHref().length + 1)), { channel: DEV, id: "g" });
  assert.throws(() => actList(svc, ME, "check", { id: "nope:x" }, ctx, redraw, NOW), /已经不在了/);
});

test("接下来: 顶上 新建 与 打开看板 (原来两端宿主手写), 点行与新建回详情地址", () => {
  const { svc, ctx, put } = setup();
  sample(put);
  const v = renderFlow(svc, ME, NOW);
  expectView(v, { slot: "space.panel" });
  assert.deepEqual(v.nodes[0], { t: "actions", items: [{ call: "new", label: "新建", icon: "plus" }] });
  assert.deepEqual(v.nodes[1], { t: "link", label: "打开看板", url: todoPageHref() });
  const open = actFlow(svc, ME, "open", { id: `${CH}:a` }, ctx, NOW);
  assert.deepEqual(todoItemOf(open.go!.slice(todoPageHref().length + 1)), { channel: CH, id: "a" });
  const fresh = todoItemOf(actFlow(svc, ME, "new", {}, ctx, NOW).go!.slice(todoPageHref().length + 1))!;
  assert.equal(fresh.channel, CH);
  assert.equal(fresh.fresh, true);
});

// 样例给 Web ?mock=todo-list 与安卓 TodoListShotTest 截图; TODO_FX=1 时重写, 平时核对样例仍是现在的画法
test("样例: 精简列表, 重点卡, 消息下挂的待办与现在的画法一致", () => {
  const { svc, put } = setup();
  sample(put);
  const fx: Record<string, PluginView> = { list: renderList(svc, ME, NOW, names), focus: renderFocus(svc, ME, NOW), chips: renderChips(svc, ME, { slot: "chat.message", ctx: { path: slotChatPath(CH) } }, NOW), flow: renderFlow(svc, ME, NOW) };
  if (process.env.TODO_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  assert.deepEqual(saved, JSON.parse(JSON.stringify(fx)));
});
