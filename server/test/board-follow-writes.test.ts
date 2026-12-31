import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_GROUP, CTX_BRIDGE_START_MS } from "@hx-aioa/protocol";
import { aop } from "../src/aop/run";
import { CtxService } from "../src/ctx/service";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { OWNER_UID, chatCore } from "./chat-core";
import { todoL2a } from "./todo-board-l2a";
import { wrows } from "./wrows";

// #1358: 任务面板的跟随与对账归待办插件, 内核在回合落定只过通用切点 agent.turn.settled; 写行按 CF 口径 (行 + 受影响的索引) 数
const PER_ITEM = 2;

async function setup(withTodo: boolean) {
  const t = chatCore();
  const w = wrows(t.sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(w.sql), () => OWNER_UID, (fn) => fn());
  const host = todoL2a(() => t.core, todos);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, kernel: { isEnabled: () => true }, l2a: withTodo ? host.l2a : { ...host.l2a, aspects: () => [] } });
  const mk = async (name: string, agentId: string) => {
    const r = await ctx.store.issue(OWNER_UID, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: "1001" }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: { gateway: "gw", agentId, accountId: "acc" } });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return ctx.store.grant(r.grant.id)!;
  };
  const a = await mk("甲", "a1");
  await mk("乙", "a2");
  const now = Date.now();
  const rows = [...Array.from({ length: 18 }, (_, i) => ({ id: `x${i}`, title: `t${i}`, state: "open" as const })), { id: "f", title: "跟随", state: "doing" as const, who: "甲" }, { id: "s", title: "存量", state: "doing" as const, who: "乙" }];
  todos.upsert(BOARD_GROUP, rows, now - CTX_BRIDGE_START_MS - 1000, OWNER_UID);
  w.n.w = 0;
  w.n.byTable.clear();
  const settle = () => aop.run(t.core, "agent.turn.settled", { grant: a, state: "done", reason: "", now }, async () => ({ board: [] as string[] }));
  return { t, w, todos, settle };
}

test("回合落定: 跟随 1 条 + 对账 1 条一批写, 每条 2 行 (pdata 行 + rev 索引), 回执只列跟随的标题; 已改待验收 (#2422) 的再落定 0 行", async () => {
  const x = await setup(true);
  const out = await x.settle();
  assert.deepEqual(out.board, ["跟随"]);
  assert.equal(x.w.n.w, 2 * PER_ITEM, JSON.stringify([...x.w.n.byTable]));
  assert.deepEqual([...x.w.n.byTable.keys()], ["pdata"]);
  for (const id of ["f", "s"]) assert.equal(x.todos.get(BOARD_GROUP, id, OWNER_UID)!.state, "needs_verify");
  x.w.n.w = 0;
  assert.deepEqual((await x.settle()).board, []);
  assert.equal(x.w.n.w, 0, "状态没变不写");
});

test("内核不再替待办插件写: 没装待办插件时回合落定切点回空, pdata 一行不写", async () => {
  const x = await setup(false);
  const out = await x.settle();
  assert.deepEqual(out.board, []);
  assert.equal(x.w.n.w, 0);
  assert.equal(x.todos.get(BOARD_GROUP, "f", OWNER_UID)!.state, "doing");
});
