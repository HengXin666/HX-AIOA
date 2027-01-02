import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, BOARD_GROUP, TASK_DONE_ASK_VERIFY, TODO_PLUGIN, type CtxPerm, type TaskDoneGuardIn, type TaskDoneGuardOut, type TodoBody } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { todoPlugin } from "../src/plugins/todo-plugin";
import { followCore } from "../src/plugins/todo-board-follow";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 看板写 done 过验收守卫 (#2422): Agent 令牌写 done 403, 写 needs_verify 可以; 主人手动照常; 插件在 task.done.guard 上按分组短路放行, 与默认实现共存
const G1 = "1001";
type Aspect = { plugin: string; run: (x: TaskDoneGuardIn, next: (y?: TaskDoneGuardIn) => TaskDoneGuardOut) => TaskDoneGuardOut };

function board(aspects: Aspect[] = []) {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: { aspects: (p: string) => (p === "task.done.guard" ? aspects : []), get: () => ({ todos }), publish: () => undefined },
  });
  const grant = (name: string, perms: CtxPerm[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name, scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
  const post = async (token: string, body: unknown) => {
    const url = new URL(`${BASE}/api/v1/ctx/board`);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  const state = (title: string) => todos.list(BOARD_GROUP).find((r) => r.title === title)?.state;
  return { core: t.core, todos, grant, post, state };
}

test("切点登记: task.done.guard 同步, 主体是所属账号, core:verify-only", () => {
  const d = AOP_POINTS["task.done.guard"];
  assert.deepEqual([d.sync, d.subject, d.subjectAt], [true, "resource-owner", "uid"]);
  assert.match(d.core, /^core:verify-only/);
});

test("Agent 令牌 POST /ctx/board 写 done: 403 提示写 needs_verify; 写 needs_verify 带 PR 链接成功", async () => {
  const t = board();
  const a = await t.grant("小澪");
  assert.equal((await t.post(a.token, { items: [{ id: "fix", title: "修登录", state: "doing", who: "Hark" }] })).status, 200);
  const done = await t.post(a.token, { items: [{ id: "fix", state: "done" }] });
  assert.equal(done.status, 403);
  assert.equal(done.body.error, TASK_DONE_ASK_VERIFY);
  assert.equal(t.state("修登录"), "doing");
  const ok = await t.post(a.token, { items: [{ id: "fix", state: "needs_verify", link: "https://github.com/o/r/pull/3" }] });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.items[0].state, "needs_verify");
});

test("主人在 App 里手动把看板行改已完成照常; 群里的 Agent 经通用 pdata 写看板行 done 被拦", () => {
  const fix = todoPlugin.pdata!.fix!;
  const prev = { channel: BOARD_GROUP, title: "修登录", state: "needs_verify", prio: 2, who: "Hark", created: 1, updated: 1 } as TodoBody;
  const next = { ...prev, state: "done" } as TodoBody;
  const core = board().core;
  const at = (who: unknown) => ({ core, acct: OWNER_UID, who: who as never });
  assert.equal((fix(prev, next, `${BOARD_GROUP}:b.g.x`, at({ owner: true })) as TodoBody).state, "done");
  const agent = { owner: false, key: { id: "k", userId: OWNER_UID, scopes: [], channels: [G1], name: "NeKo-PM" } };
  assert.throws(() => fix(prev, next, `${BOARD_GROUP}:b.g.x`, at(agent)), new RegExp(TASK_DONE_ASK_VERIFY));
  const life = { ...prev, channel: G1 } as TodoBody;
  assert.equal((fix(life, { ...life, state: "done" } as TodoBody, `${G1}:t1`, at(agent)) as TodoBody).state, "done", "生活待办不受看板守卫影响");
});

test("插件在 task.done.guard 上按分组短路放行, 另一个插件条件收紧, 与默认实现共存", async () => {
  const fast: Aspect = { plugin: "fast-lane", run: (x, next) => (x.item.id.includes(".fast-") ? { allow: true } : next()) };
  const strict: Aspect = { plugin: "strict", run: (x, next) => (x.item.id.includes(".lock-") ? { allow: false, why: "锁定中" } : next()) };
  const t = board([fast, strict]);
  const a = await t.grant("小澪");
  await t.post(a.token, { items: [{ id: "fast-1", title: "快车道", state: "doing" }, { id: "lock-1", title: "锁定", state: "doing" }, { id: "slow-1", title: "普通", state: "doing" }] });
  assert.equal((await t.post(a.token, { items: [{ id: "fast-1", state: "done" }] })).status, 200);
  assert.equal(t.state("快车道"), "done");
  const lock = await t.post(a.token, { items: [{ id: "lock-1", state: "done" }] });
  assert.deepEqual([lock.status, lock.body.error], [403, "锁定中"]);
  const slow = await t.post(a.token, { items: [{ id: "slow-1", state: "done" }] });
  assert.deepEqual([slow.status, slow.body.error], [403, TASK_DONE_ASK_VERIFY], "没被插件认领的走 core:verify-only");
});

test("看板跟随回合: 停下的进行中改待验收, 出错的改挂起", async () => {
  const item = { id: "b.g.x", title: "修登录", state: "doing", prio: 2, who: "Hark", created: 1, updated: 1 } as never;
  assert.equal((await followCore({ state: "done", reason: "", items: [item], now: 1 })).inputs[0]!.state, "needs_verify");
  assert.equal((await followCore({ state: "error", reason: "挂了", items: [item], now: 1 })).inputs[0]!.state, "hold");
});
