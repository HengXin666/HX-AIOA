import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_GROUP, BRIDGE_REASON, CTX_BRIDGE_START_MS, TODO_PLUGIN } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { boardReconcile as reconcile } from "../src/plugins/todo-board-follow";
import { todoL2a } from "./todo-board-l2a";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

const boardReconcile = async (t: { core: Parameters<typeof reconcile>[0]; todos: TodoStore }, now: number) => (await reconcile(t.core, { todos: t.todos } as never, OWNER_UID, now)).map((x) => x.title);

// #16307: 部署前挂着的进行中 (没有新回合落定, 看板跟随碰不到) 由存量对账清掉; 真在跑, 刚派出, 非桥接负责人的不动
const G1 = "1001";
const TARGET = { gateway: "gw", agentId: "a1", accountId: "acc" };

function setup() {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: todoL2a(() => t.core, todos).l2a,
  });
  const lead = ctx.store.issue(OWNER_UID, { kind: "local", name: "NeKo-PM", scope: { kind: "room", channel: G1 }, perms: ["read", "send"], ttlMs: 86_400_000 });
  const bridge = async (name: string, agentId: string, ttlMs = 86_400_000) => {
    const r = await ctx.store.issue(OWNER_UID, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: { ...TARGET, agentId } });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return ctx.store.grant(r.grant.id)!;
  };
  const req = async (method: string, items?: unknown[]) => {
    const url = new URL(`${BASE}/api/v1/ctx/board`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${(await lead).token}` }, ...(items ? { body: JSON.stringify({ items }) } : {}) }), url);
    assert.equal(res.status, 200, await res.clone().text());
    return res;
  };
  return { ...t, ctx, todos, bridge, req };
}

test("存量对账: 负责人空闲的进行中改待验收, 上一回合失败/令牌已结束的改挂起, 都写原因; 在跑的, 刚派的, 非桥接负责人的不动", async () => {
  const t = setup();
  const now = Date.now();
  const idle = await t.bridge("服务端开发-衡璟", "a1");
  const failed = await t.bridge("服务端性能-衡峻", "a2");
  const busy = await t.bridge("服务端开发-小月", "a3");
  const gone = await t.bridge("服务端开发-衡沨", "a4", 1);
  t.ctx.store.bridge({ gid: failed.id, seq: 3, room: G1, gateway: "gw", mid: "m3", state: "failed", reason: BRIDGE_REASON.unstarted, at: now - 3600_000, done: now - 3000_000 });
  t.ctx.store.bridge({ gid: busy.id, seq: 4, room: G1, gateway: "gw", mid: "m4", state: "forwarded", reason: "", at: now - 1000, done: 0 });
  void idle, void gone;
  await t.req("POST", [
    { id: "s1", title: "空闲的", state: "doing", who: "服务端开发-衡璟", note: "原说明" },
    { id: "s2", title: "叫不醒的", state: "doing", who: "服务端性能-衡峻" },
    { id: "s3", title: "真在跑的", state: "doing", who: "服务端开发-小月" },
    { id: "s4", title: "令牌没了的", state: "doing", who: "服务端开发-衡沨" },
    { id: "s5", title: "本地Agent的", state: "doing", who: "调度统计-衡渚" },
    { id: "s6", title: "一半本地的", state: "doing", who: "服务端开发-衡璟, 调度统计-衡渚" },
  ]);
  assert.deepEqual(await boardReconcile(t, now), [], "刚写的 5 分钟内不动 (派出去等开工)");
  const later = now + CTX_BRIDGE_START_MS + 1000;
  const changed = await boardReconcile(t, later);
  assert.deepEqual(changed.sort(), ["令牌没了的", "叫不醒的", "空闲的"].sort());
  const rows = new Map(t.todos.list(BOARD_GROUP).map((r) => [r.title, r]));
  assert.equal(rows.get("空闲的")!.state, "needs_verify");
  assert.match(rows.get("空闲的")!.note ?? "", /负责人已停.*\n原说明$/);
  assert.match(rows.get("叫不醒的")!.note ?? "", /执行失败: @ 后 5 分钟没开工/);
  assert.match(rows.get("令牌没了的")!.note ?? "", /执行失败: 负责人的接入令牌已结束/);
  for (const k of ["真在跑的", "本地Agent的", "一半本地的"]) assert.equal(rows.get(k)!.state, "doing", k);
  assert.deepEqual(await boardReconcile(t, later + 1000), [], "已挂起的不重复改");
});

test("读看板时顺手对账: GET /ctx/board 读到的已是待验收", async () => {
  const t = setup();
  await t.bridge("写手", "a1");
  await t.req("POST", [{ id: "r1", title: "旧活", state: "doing", who: "写手" }]);
  const row = t.todos.list(BOARD_GROUP).find((r) => r.title === "旧活")!;
  t.todos.upsert(BOARD_GROUP, [{ id: row.id, note: "部署前派的" }], Date.now() - CTX_BRIDGE_START_MS - 1000, OWNER_UID);
  const body = (await (await t.req("GET")).json()) as { items: { title: string; state: string }[] };
  assert.equal(body.items.find((x) => x.title === "旧活")!.state, "needs_verify");
});
