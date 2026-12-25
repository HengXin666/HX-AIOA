import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { TODO_SHARE_AREA, itemDueText, parseItemDue, todoItemOf, todoItemPath, type PluginView, type TodoInput, type TodoItemRef, type ViewFlowNode, type ViewNode } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";
import { memSql } from "./sql";

// #1310: 待办详情与编辑原来 Web TodoSheet / TodoEdit 与安卓 TodoSheet.kt / TodoEdit.kt 各写一份, 现在待办插件借看板的 app.page 挂载出
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { actItem, itemAt, renderItem } = await import("../src/plugins/todo-item-view");

const ME = "u_me";
const ALICE = "u_alice";
const CH = "plugin-todo";
const NOW = Date.UTC(2026, 11, 25, 2, 0);
const HOUR = 3_600_000;
const FX_URL = new URL("../../protocol/fixtures/plugin-view/todo-item.json", import.meta.url);
type Share = { owner: string; rid: string; role: "read" | "write" };

function setup(shares: Share[] = []) {
  const sql = memSql();
  const todos = new TodoStore(sql, new PDataStore(sql), () => ME, (fn) => fn());
  const svc = { todos, remind: { kick: () => undefined } } as never;
  const core = { users: { ownerId: () => ME, get: () => null }, sockets: { toAllClients: () => undefined, clients: () => [] }, shares: { list: () => [] }, l2a: { publish: () => undefined }, toAccount: () => undefined };
  const ctx = {
    core: () => core,
    shared: (uid: string, type: string) => (uid === ME && type === TODO_SHARE_AREA ? shares : []),
    access: (uid: string, type: string, rid: string, owner = uid) => (uid === owner ? "owner" : (shares.find((s) => s.owner === owner && s.rid === rid && type === TODO_SHARE_AREA)?.role ?? null)),
  } as never;
  let n = 0;
  const put = (input: TodoInput, acct = ME) => assert.equal(typeof todos.upsert(CH, [input], NOW - 40 * HOUR + n++ * HOUR, acct), "object");
  return { svc, ctx, put, todos };
}

function sample(put: ReturnType<typeof setup>["put"]) {
  put({ id: "a", title: "待办插件「接下来」视图", area: "开发", repo: "HengXin666/HX-AIOA", issue: 1100, state: "doing", star: true, lead: "看板开发-小澪", leadId: "ctx_a", who: "Codex", src: 42, note: "照 NextTodo 的轨道列表, 两端只按通用节点画。" });
  put({ id: "b", title: "看板改走插件界面", area: "开发", parent: "a", due: NOW + 5 * HOUR, prio: 1, remind: 15 });
  put({ id: "c", title: "两端删手写详情", area: "开发", parent: "a", after: ["b"] });
  put({ id: "d", title: "交电费", area: "生活", due: NOW - 2 * HOUR, every: { unit: "month", n: 1, tz: 480 } });
}

const at = (ref: TodoItemRef) => ({ slot: "app.page" as const, ctx: { path: todoItemPath(ref) } });
const flows = (v: PluginView): ViewFlowNode[] => v.nodes.filter((n): n is ViewFlowNode => n.t === "flow");
const formOf = (v: PluginView) => (v.nodes[0] as Extract<ViewNode, { t: "section" }>).nodes.find((n): n is Extract<ViewNode, { t: "form" }> => n.t === "form")!;
const ref = (id: string, more: Partial<TodoItemRef> = {}): TodoItemRef => ({ channel: CH, id, ...more });

test("位置: 详情路径来回一致, 看板路径不是详情", () => {
  const r = { channel: "g/1", id: "m-x", fresh: true, parent: "a", area: "生活", owner: ALICE };
  assert.deepEqual(todoItemOf(todoItemPath(r)), r);
  assert.equal(itemAt({ slot: "app.page", ctx: { path: "chat/g1" } }), null);
  assert.deepEqual(itemAt(at(ref("a"))), ref("a"));
});

test("截止的写法: 快捷词, 日期时间, 只写日期, 认不出", () => {
  assert.equal(parseItemDue("", NOW), null);
  assert.equal(itemDueText(parseItemDue("今晚", NOW)!), "2026-12-25 21:00");
  assert.equal(itemDueText(parseItemDue("明早", NOW)!), "2026-12-26 09:00");
  assert.equal(itemDueText(parseItemDue("下周一", NOW)!), "2026-12-28 09:00");
  assert.equal(itemDueText(parseItemDue("2027-1-2 8:30", NOW)!), "2027-01-02 08:30");
  assert.equal(itemDueText(parseItemDue("12-31", NOW)!), "2026-12-31 18:00");
  assert.equal(parseItemDue("2-30", NOW), undefined);
  assert.equal(parseItemDue("下辈子", NOW), undefined);
});

test("详情: 状态与优先级自动提交, 属性, 链接, 上级与子项, 动作; 改状态与重点写进待办", async () => {
  const { svc, ctx, put, todos } = setup();
  sample(put);
  const v = renderItem(svc, ME, ctx, ref("a"), NOW);
  expectView(v, { slot: "app.page" });
  const head = v.nodes[0] as Extract<ViewNode, { t: "section" }>;
  assert.equal(head.title, "待办插件「接下来」视图");
  assert.equal(formOf(v).auto, true);
  assert.ok(head.nodes.some((n) => n.t === "link" && n.url === "#/chat/plugin-todo/42"));
  assert.deepEqual(flows(v).map((f) => f.title), ["子项"]);
  assert.deepEqual(flows(v)[0]!.items.map((i) => i.id), [`${CH}:b`, `${CH}:c`]);
  assert.equal(v.refresh?.data, true);
  const c = renderItem(svc, ME, ctx, ref("c"), NOW);
  assert.deepEqual(flows(c).map((f) => f.title), ["前置", "上级", "子项"]);
  await actItem(svc, ME, "set", { state: "hold", prio: "1" }, ctx, ref("c"), NOW);
  assert.equal(todos.get(CH, "c", ME)?.state, "hold");
  assert.equal(todos.get(CH, "c", ME)?.prio, 1);
  const s = await actItem(svc, ME, "star", {}, ctx, ref("c"), NOW);
  assert.equal(s.toast, "已标为重点");
  assert.equal(todos.get(CH, "c", ME)?.star, true);
});

test("周期待办: 完成排到下一期, 撤销退回", async () => {
  const { svc, ctx, put, todos } = setup();
  sample(put);
  const r = await actItem(svc, ME, "set", { state: "done", prio: "2" }, ctx, ref("d"), NOW);
  assert.match(r.toast!, /^已排到下一期 2027-01-/);
  assert.equal(todos.get(CH, "d", ME)?.state, "open");
  assert.ok(formOf(r.view!) && (r.view!.nodes.at(-1) as Extract<ViewNode, { t: "actions" }>).items.some((a) => a.call === "undo"));
  await actItem(svc, ME, "undo", {}, ctx, ref("d"), NOW);
  assert.equal(todos.get(CH, "d", ME)?.due, NOW - 2 * HOUR);
  assert.equal(todos.get(CH, "d", ME)?.runs, 0);
});

test("编辑: 表单带全部字段, 保存写回 (分区自定义, 截止, 提醒, 前置); 前置成环被拒", async () => {
  const { svc, ctx, put, todos } = setup();
  sample(put);
  const e = await actItem(svc, ME, "edit", {}, ctx, ref("b"), NOW);
  expectView(e.view!, { slot: "app.page" });
  assert.equal(e.view!.refresh, undefined);
  const f = formOf(e.view!);
  assert.deepEqual(f.fields.slice(0, 12).map((x) => x.name), ["title", "note", "state", "prio", "area", "areaNew", "due", "remind", "alarm", "every", "everyN", "star"]);
  assert.ok(!f.fields.some((x) => x.label.includes("两端删手写详情")), "等着它的后续不能再当它的前置");
  const save = f.actions[0]!;
  const form = Object.fromEntries(f.fields.map((x) => [x.name, x.value ?? ""]));
  const r = await actItem(svc, ME, "save", { ...form, ...save.args, title: "看板改走插件界面 (改)", areaNew: "插件", due: "明早", remind: "0" }, ctx, ref("b"), NOW);
  assert.equal(r.toast, "已保存");
  const b = todos.get(CH, "b", ME)!;
  assert.equal(b.title, "看板改走插件界面 (改)");
  assert.equal(b.area, "插件");
  assert.equal(itemDueText(b.due!), "2026-12-26 09:00");
  assert.equal(b.remind, 0);
  assert.equal(b.parent, "a");
  await assert.rejects(actItem(svc, ME, "save", { ...form, a_0: "c", a0: true }, ctx, ref("b"), NOW), /环|after/);
  await assert.rejects(actItem(svc, ME, "save", { ...form, due: "下辈子" }, ctx, ref("b"), NOW), /截止写成/);
});

test("新建与加子项: 新建位置先是表单, 保存后同一位置是详情; 子项挂在父项下", async () => {
  const { svc, ctx, put, todos } = setup();
  sample(put);
  const fresh = ref("m-new", { fresh: true, area: "生活" });
  const v = renderItem(svc, ME, ctx, fresh, NOW);
  assert.equal(formOf(v).fields.find((x) => x.name === "area")?.value, "生活");
  assert.ok(!formOf(v).actions.some((a) => a.call === "cancel"));
  await actItem(svc, ME, "save", { title: "买猫粮", state: "open", prio: "2", area: "生活", due: "", remind: "off", every: "off", everyN: 1 }, ctx, fresh, NOW);
  assert.equal(todos.get(CH, "m-new", ME)?.title, "买猫粮");
  assert.equal(renderItem(svc, ME, ctx, fresh, NOW).nodes[0]!.t, "section");
  const s = await actItem(svc, ME, "sub", {}, ctx, ref("a"), NOW);
  const sf = formOf(s.view!);
  const r = await actItem(svc, ME, "save", { ...Object.fromEntries(sf.fields.map((x) => [x.name, x.value ?? ""])), ...sf.actions[0]!.args, title: "补截图" }, ctx, ref("a"), NOW);
  assert.equal(r.toast, "已新建");
  assert.ok(todos.list(CH, ME).some((t) => t.title === "补截图" && t.parent === "a" && t.area === "开发"));
});

test("删除与勾选: 删掉后位置写已不在; 子项勾完成", async () => {
  const { svc, ctx, put, todos } = setup();
  sample(put);
  await actItem(svc, ME, "check", { id: `${CH}:b` }, ctx, ref("a"), NOW);
  assert.equal(todos.get(CH, "b", ME)?.state, "done");
  const r = await actItem(svc, ME, "remove", {}, ctx, ref("c"), NOW);
  assert.equal(r.toast, "已删除");
  assert.equal(todos.get(CH, "c", ME), null);
  assert.equal(renderItem(svc, ME, ctx, ref("c"), NOW).nodes[0]!.t, "empty");
});

test("共享: 只读的看得到不给改, 硬调被拒; 没共享的分区看不到", async () => {
  const { svc, ctx, put } = setup([{ owner: ALICE, rid: "家务", role: "read" }]);
  put({ id: "x", title: "洗碗", area: "家务" }, ALICE);
  put({ id: "y", title: "私事", area: "生活" }, ALICE);
  const v = renderItem(svc, ME, ctx, ref("x", { owner: ALICE }), NOW);
  expectView(v, { slot: "app.page" });
  assert.ok(!v.nodes.some((n) => n.t === "actions"));
  await assert.rejects(actItem(svc, ME, "star", {}, ctx, ref("x", { owner: ALICE }), NOW), /只读/);
  assert.equal(renderItem(svc, ME, ctx, ref("y", { owner: ALICE }), NOW).nodes[0]!.t, "empty");
});

// 样例给安卓 AppShotsInnerTest / TodoNextShotTest (24-todo-detail, 24-todo-edit, 24-todo-edit-after) 与 Web ?mock=todo-item 截图; TODO_FX=1 时重写, 平时核对样例仍是现在的画法
test("截图样例: 详情, 编辑, 新建", async () => {
  const { svc, ctx, put } = setup();
  sample(put);
  const fx: Record<string, PluginView> = {
    detail: renderItem(svc, ME, ctx, ref("a"), NOW),
    edit: (await actItem(svc, ME, "edit", {}, ctx, ref("c"), NOW)).view!,
    fresh: renderItem(svc, ME, ctx, ref("m-new", { fresh: true }), NOW),
  };
  if (process.env.TODO_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  for (const k of Object.keys(fx)) expectView(saved[k]!, { slot: "app.page" });
  assert.deepEqual(saved, fx);
});
