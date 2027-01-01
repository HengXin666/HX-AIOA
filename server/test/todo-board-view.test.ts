import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { downgradeView, TODO_SHARE_AREA, type PluginView, type TodoInput, type ViewFlowNode, type ViewKanbanNode, type ViewNode } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";
import { memSql } from "./sql";

// #1309: 待办看板原来 Web TodoBoard.tsx 与安卓 TodoBoard.kt 各写一份, 现在待办插件出 hengxin666.todo.board (app.page / space.panel)
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { actBoard, renderBoard } = await import("../src/plugins/todo-board-view");

const ME = "u_me";
const ALICE = "u_alice";
const CH = "plugin-todo";
const DEV = "g-dev";
const NOW = Date.UTC(2026, 11, 25, 2, 0);
const HOUR = 3_600_000;
const FX_URL = new URL("../../protocol/fixtures/plugin-view/todo-board.json", import.meta.url);
type Share = { owner: string; rid: string; role: "read" | "write" };

function setup(shares: Share[] = []) {
  const sql = memSql();
  const todos = new TodoStore(sql, new PDataStore(sql), () => ME, (fn) => fn());
  const svc = { todos, remind: { kick: () => undefined } } as never;
  const kv = new Map<string, unknown>();
  const core = {
    users: { ownerId: () => ME, get: (id: string) => (id === ALICE ? { name: "alice", display: "爱丽丝" } : null) },
    sockets: { toAllClients: () => undefined, clients: () => [] },
    shares: { list: () => [] },
    l2a: { publish: () => undefined },
    toAccount: () => undefined,
  };
  const ctx = {
    core: () => core,
    storage: { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)) },
    shared: (uid: string, type: string) => (uid === ME && type === TODO_SHARE_AREA ? shares : []),
    access: (uid: string, type: string, rid: string, owner = uid) => (uid === owner ? "owner" : (shares.find((s) => s.owner === owner && s.rid === rid && type === TODO_SHARE_AREA)?.role ?? null)),
  } as never;
  let n = 0;
  const put = (grp: string, input: TodoInput, acct = ME) => assert.equal(typeof todos.upsert(grp, [input], NOW - 40 * HOUR + n++ * HOUR, acct), "object");
  return { svc, ctx, put, todos };
}

// 截图样例同 Web ?mock=todo-next 的口味: 派活方, 分区, 仓库, 前置, 父子, 截止各有几条
function sample(put: ReturnType<typeof setup>["put"]) {
  put(CH, { id: "a", title: "待办插件「接下来」视图", area: "开发", repo: "HengXin666/HX-AIOA", issue: 1100, state: "doing", star: true, lead: "看板开发-小澪", leadId: "ctx_a", who: "Codex" });
  put(CH, { id: "b", title: "看板改走插件界面", area: "开发", repo: "HengXin666/HX-AIOA", issue: 1309, parent: "a", due: NOW + 5 * HOUR, prio: 1, lead: "看板开发-小澪", leadId: "ctx_a" });
  put(CH, { id: "c", title: "两端删手写看板", area: "开发", repo: "HengXin666/HX-AIOA", parent: "a", after: ["b"], lead: "看板开发-小澪", leadId: "ctx_a" });
  put(CH, { id: "d", title: "网关额度预警同组切换", area: "开发", repo: "HengXin666/HX-Gate", state: "done", lead: "网关开发-白泽", leadId: "ctx_b", who: "Hark 2" });
  put(CH, { id: "e", title: "换出口 IP 后再重发", area: "开发", repo: "HengXin666/HX-Gate", state: "hold", lead: "网关开发-白泽", leadId: "ctx_b" });
  put(CH, { id: "f", title: "交电费", area: "生活", due: NOW - 2 * HOUR, prio: 1 });
  put(CH, { id: "g", title: "给猫约体检", area: "生活", due: NOW + 50 * HOUR });
  put(CH, { id: "h", title: "周报整理", area: "工作", prio: 3 });
  put(CH, { id: "i", title: "看完 Rust 异步那一章", area: "学习", state: "done" });
  put(DEV, { id: "j", title: "截图基线重拍", area: "开发", repo: "HengXin666/HX-AIOA" });
}

const flows = (nodes: ViewNode[]): ViewFlowNode[] => nodes.flatMap((n) => (n.t === "flow" ? [n] : n.t === "section" ? flows(n.nodes) : []));
const kanban = (v: PluginView) => v.nodes.find((n): n is ViewKanbanNode => n.t === "kanban");
const titles = (v: PluginView) => flows(v.nodes).flatMap((f) => f.items.map((i) => i.title));
const form = (v: PluginView) => v.nodes.find((n): n is Extract<ViewNode, { t: "form" }> => n.t === "form")!;
// 范围 / 来源在顶上工具条的分段 (1.13)
function seg(v: PluginView) {
  const bar = v.nodes[0] as Extract<ViewNode, { t: "toolbar" }>;
  assert.equal(bar.t, "toolbar");
  const s = bar.segmented!;
  return { id: s.id, value: s.value, items: s.items.map((i) => i.value) };
}
const page = (channel?: string) => ({ slot: "app.page" as const, ctx: channel ? { path: `chat/${channel}` } : {} });

test("默认 接下来: 只列能做的, 等前置 / 已完成折起; 顶上是自动提交的看法表单与折起的筛选", async () => {
  const { svc, ctx, put } = setup();
  sample(put);
  const v = await renderBoard(svc, ME, ctx, page(), NOW);
  expectView(v, { slot: "app.page" });
  const form = v.nodes[0] as Extract<ViewNode, { t: "form" }>;
  assert.equal(form.auto, true);
  assert.deepEqual(form.fields.map((f) => f.name), ["axis"]);
  const head = flows(v.nodes)[0]!;
  assert.equal(head.title, "接下来");
  assert.ok(head.items.some((i) => i.title === "交电费" && i.tone === "danger"));
  assert.ok(!head.items.some((i) => i.title === "两端删手写看板"));
  assert.ok(v.nodes.some((n) => n.t === "section" && n.title === "在等前置 1 条" && n.fold));
  assert.equal(v.refresh?.data, true);
});

test("切到 看板: 按状态分列, 状态存下来, 重取仍是看板; 勾选与移列改待办", async () => {
  const { svc, ctx, put, todos } = setup();
  sample(put);
  const r = await actBoard(svc, ME, "pick", { axis: "state" }, ctx, page(), NOW);
  const k = kanban(r.view!)!;
  assert.deepEqual(k.columns.map((c) => c.id), ["open", "doing", "hold"]);
  assert.ok(k.check && k.move && k.open);
  expectView(await renderBoard(svc, ME, ctx, page(), NOW), { slot: "app.page" });
  assert.ok(kanban(await renderBoard(svc, ME, ctx, page(), NOW)));
  const m = await actBoard(svc, ME, "move", { id: `${CH}:g`, to: "doing" }, ctx, page(), NOW);
  assert.equal(m.toast, "已移到\u2018进行中\u2019");
  assert.equal(todos.get(CH, "g", ME)?.state, "doing");
  await actBoard(svc, ME, "check", { id: `${CH}:g` }, ctx, page(), NOW);
  assert.equal(todos.get(CH, "g", ME)?.state, "done");
  await assert.rejects(actBoard(svc, ME, "move", { id: `${CH}:g`, to: "nope" }, ctx, page(), NOW), /没有这一列/);
});

test("筛选: 优先级, 分区多选, 显示已完成; 清除筛选保留 显示已完成", async () => {
  const { svc, ctx, put } = setup();
  sample(put);
  await actBoard(svc, ME, "pick", { axis: "area" }, ctx, page(), NOW);
  const v = await actBoard(svc, ME, "filter", { part: "area", a_0: "生活", a_1: "开发", a0: true, a1: false }, ctx, page(), NOW);
  assert.deepEqual(titles(v.view!).sort(), ["交电费", "给猫约体检"].sort());
  const w = await actBoard(svc, ME, "filter", { part: "flt", done: true, star: false, issue: false, p1: true, p2: false, p3: false }, ctx, page(), NOW);
  assert.deepEqual(titles(w.view!), ["交电费"]);
  const x = await actBoard(svc, ME, "clear", {}, ctx, page(), NOW);
  assert.ok(titles(x.view!).includes("看完 Rust 异步那一章"));
  assert.ok(titles(x.view!).includes("周报整理"));
});

test("群里: 范围 本群 / 全部, 各位置的视图状态分开存", async () => {
  const { svc, ctx, put } = setup();
  sample(put);
  const v = await actBoard(svc, ME, "pick", { axis: "date", scope: "chat" }, ctx, page(DEV), NOW);
  assert.deepEqual(form(v.view!).fields.map((f) => f.name), ["axis"]);
  assert.deepEqual(seg(v.view!), { id: "scope", value: "chat", items: ["chat", "all"] });
  assert.deepEqual(titles(v.view!), ["截图基线重拍"]);
  const all = await actBoard(svc, ME, "pick", { axis: "date", scope: "all" }, ctx, page(DEV), NOW);
  assert.ok(titles(all.view!).length > 3);
  const home = await renderBoard(svc, ME, ctx, page(), NOW);
  assert.equal(flows(home.nodes)[0]!.title, "接下来");
});

test("分段只提交自己那个字段: 切范围不动看法; 老端 (没带 vf) 降级成自动提交的下拉, 字段名同分段 id", async () => {
  const { svc, ctx, put } = setup();
  sample(put);
  await actBoard(svc, ME, "pick", { axis: "area" }, ctx, page(DEV), NOW);
  const v = await actBoard(svc, ME, "pick", { scope: "all" }, ctx, page(DEV), NOW);
  assert.equal(form(v.view!).fields[0]!.value, "area");
  assert.equal(seg(v.view!).value, "all");
  const old = downgradeView(v.view!, new Set());
  const f = old.nodes[0] as Extract<ViewNode, { t: "section" }>;
  const sel = f.nodes.find((n): n is Extract<ViewNode, { t: "form" }> => n.t === "form")!;
  assert.deepEqual([sel.auto, sel.fields[0]!.name, sel.fields[0]!.value, sel.actions[0]!.call], [true, "scope", "all", "pick"]);
  expectView(old, { slot: "app.page" });
});

test("派活方: 每个派活方一节, 已完成的勾选是清除", async () => {
  const { svc, ctx, put, todos } = setup();
  sample(put);
  const v = await actBoard(svc, ME, "pick", { axis: "lead" }, ctx, page(), NOW);
  const gate = v.view!.nodes.find((n) => n.t === "section" && n.title === "网关开发-白泽") as Extract<ViewNode, { t: "section" }>;
  const done = flows(gate.nodes).find((f) => f.title === "已完成 · 勾选清除")!;
  assert.equal(done.check?.call, "wipe");
  const r = await actBoard(svc, ME, "wipe", { id: `${CH}:d` }, ctx, page(), NOW);
  assert.equal(r.toast, "已清除\u2018网关额度预警同组切换\u2019");
  assert.equal(todos.get(CH, "d", ME), null);
  await assert.rejects(actBoard(svc, ME, "wipe", { id: `${CH}:e` }, ctx, page(), NOW), /只能清除已完成的/);
});

test("来源: 共享给我的分区可以切过去看; 只读的不给勾选, 硬调也被拒", async () => {
  const { svc, ctx, put } = setup([{ owner: ALICE, rid: "家务", role: "read" }]);
  put(CH, { id: "x", title: "洗碗", area: "家务" }, ALICE);
  put(CH, { id: "y", title: "私事", area: "生活" }, ALICE);
  const v = await actBoard(svc, ME, "pick", { axis: "area", src: ALICE }, ctx, page(), NOW);
  assert.deepEqual(form(v.view!).fields.map((f) => f.name), ["axis"]);
  assert.deepEqual(seg(v.view!), { id: "src", value: ALICE, items: ["mine", ALICE] });
  assert.deepEqual(titles(v.view!), ["洗碗"]);
  assert.ok(flows(v.view!.nodes).every((f) => !f.check));
  await assert.rejects(actBoard(svc, ME, "check", { id: `${CH}:x` }, ctx, page(), NOW), /只读/);
});

test("空态: 没有待办与筛选后没有", async () => {
  const { svc, ctx, put } = setup();
  const v = await renderBoard(svc, ME, ctx, page(), NOW);
  assert.ok(v.nodes.some((n) => n.t === "empty" && n.text.startsWith("还没有待办")));
  put(CH, { id: "a", title: "A", area: "生活", prio: 2 });
  const w = await actBoard(svc, ME, "filter", { part: "flt", done: false, star: true, issue: false, p1: true, p2: true, p3: true }, ctx, page(), NOW);
  assert.ok(w.view!.nodes.some((n) => n.t === "empty" && n.text === "筛选后没有待办。"));
  assert.ok(w.view!.nodes.some((n) => n.t === "actions" && n.items[0]!.call === "clear"));
});

// 样例给 Web ?mock=todo-next 之外的安卓 AppShotsInnerTest (24-todo-board*) 截图; TODO_FX=1 时重写, 平时核对样例仍是现在的画法
test("截图样例: 接下来, 看板, 分区, 派活方, 群里, 空", async () => {
  const fx: Record<string, PluginView> = {};
  for (const axis of ["next", "state", "area", "lead"]) {
    const { svc, ctx, put } = setup();
    sample(put);
    fx[axis] = (await actBoard(svc, ME, "pick", { axis }, ctx, page(), NOW)).view!;
  }
  const g = setup();
  sample(g.put);
  fx.chat = (await actBoard(g.svc, ME, "pick", { axis: "next", scope: "all" }, g.ctx, page(DEV), NOW)).view!;
  const e = setup();
  fx.empty = await renderBoard(e.svc, ME, e.ctx, page(), NOW);
  if (process.env.TODO_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  for (const k of Object.keys(fx)) expectView(saved[k]!, { slot: "app.page" });
  assert.deepEqual(saved, fx);
});
