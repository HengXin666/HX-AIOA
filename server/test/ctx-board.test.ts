import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, BOARD_GROUP, TODO_PLUGIN, type CtxPerm } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 任务看板 (#1062): 外接令牌读整块板 (read), 只写自己那组 (send), 不能删; 写完推 pdata_sync
const G1 = "1001";

function setup(enabled = true) {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  const pushed: unknown[] = [];
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => enabled && uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: { aspects: () => [], get: () => ({ todos }), publish: (...a: unknown[]) => void pushed.push(a) },
  });
  const grant = (name: string, perms: CtxPerm[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name, scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
  const req = async (token: string, method: string, body?: unknown, q = "") => {
    const url = new URL(`${BASE}/api/v1/ctx/board${q}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { ...t, todos, grant, req, pushed };
}

test("看板: 写自己那组盖上派活方, 读到全部组, mine 只看自己的", async () => {
  const t = setup();
  const a = await t.grant("小澪");
  const b = await t.grant("小凛");
  const w = await t.req(a.token, "POST", { items: [{ id: "i1062", title: "待办看板", state: "doing", who: "子 Agent", link: "https://github.com/HengXin666/HX-AIOA/issues/1062" }] });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.deepEqual(w.body.items[0], { id: "i1062", title: "待办看板", state: "doing", lead: "小澪", leadId: a.grant.id, mine: true, updated: w.body.items[0].updated, who: "子 Agent", link: "https://github.com/HengXin666/HX-AIOA/issues/1062" });
  await t.req(b.token, "POST", { items: [{ id: "i1", title: "别的活", state: "done" }] });
  const all = await t.req(a.token, "GET");
  assert.deepEqual(all.body.items.map((x: any) => [x.lead, x.id, x.mine]).sort(), [["小凛", "i1", false], ["小澪", "i1062", true]]);
  const mine = await t.req(b.token, "GET", undefined, "?mine=1");
  assert.deepEqual(mine.body.items.map((x: any) => x.id), ["i1"]);
  assert.equal(mine.body.items[0].doneAt > 0, true);
  const rows = t.todos.list(BOARD_GROUP);
  assert.deepEqual(rows.map((r) => r.id).sort(), [`b.${a.grant.id}.i1062`, `b.${b.grant.id}.i1`].sort());
  assert.equal(t.pushed.length, 2);
});

test("看板: 同 id 更新只改自己那条, 伪造派活方的字段被拒", async () => {
  const t = setup();
  const a = await t.grant("小澪");
  const b = await t.grant("小凛");
  await t.req(a.token, "POST", { items: [{ id: "x", title: "A 的活" }] });
  await t.req(b.token, "POST", { items: [{ id: "x", title: "B 的活" }] });
  const up = await t.req(a.token, "POST", { items: [{ id: "x", state: "done" }] });
  assert.equal(up.body.items[0].title, "A 的活");
  assert.equal(t.todos.list(BOARD_GROUP).find((r) => r.leadId === b.grant.id)?.state, "open");
  const fake = await t.req(a.token, "POST", { items: [{ id: "y", title: "冒名", lead: "小凛", leadId: b.grant.id }] });
  assert.equal(fake.status, 400);
  const drop = await t.req(a.token, "POST", { items: [{ id: "x", state: "dropped" }] });
  assert.equal(drop.status, 400);
});

test("看板判权: 只读令牌能读不能写, 插件没启用 404, 没有删除", async () => {
  const t = setup();
  const ro = await t.grant("只读", ["read"]);
  assert.equal((await t.req(ro.token, "GET")).status, 200);
  assert.equal((await t.req(ro.token, "POST", { items: [{ id: "a", title: "x" }] })).status, 403);
  assert.equal((await t.req(ro.token, "DELETE")).status, 404);
  const off = setup(false);
  const g = await off.grant("小澪");
  assert.equal((await off.req(g.token, "GET")).status, 404);
});

test("切点登记: todo.board.read / todo.board.write 在 AOP_POINTS, 服务端运行", () => {
  assert.equal(AOP_POINTS["todo.board.read"].run, "server");
  assert.equal(AOP_POINTS["todo.board.write"].issue, "#1062");
});
