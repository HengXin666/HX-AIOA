import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, BOARD_GROUP, TODO_DONE_SELF, TODO_PLUGIN, todoDoneDeny, type CtxPerm, type TodoBody } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { todoPlugin } from "../src/plugins/todo-plugin";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #2310 (调研 D25): 落定不等于待办完成, 负责人 Agent 不能把自己的活勾成已完成, 只能验收人 (派活方或主人) 勾
const G1 = "1001";

function board() {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: { aspects: () => [], get: () => ({ todos }), publish: () => undefined },
  });
  const grant = (name: string, perms: CtxPerm[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name, scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
  const post = async (token: string, body: unknown) => {
    const url = new URL(`${BASE}/api/v1/ctx/board`);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { todos, grant, post };
}

test("#2310 切点登记: todo.done.check 同步, 主体是待办所属账号", () => {
  const d = AOP_POINTS["todo.done.check"];
  assert.deepEqual([d.sync, d.subject, d.subjectAt], [true, "resource-owner", "uid"]);
});

test("#2310 core: 只拦 Agent 把自己负责的活改成已完成; 人, 派活方, 已完成的再写都照常", () => {
  const x = { uid: "u", by: "续9", agent: true, from: "doing" as const, to: "done" as const, who: "续9, 续10" };
  assert.equal(todoDoneDeny(x).deny, TODO_DONE_SELF);
  assert.deepEqual(todoDoneDeny({ ...x, agent: false }), {}, "人照常");
  assert.deepEqual(todoDoneDeny({ ...x, who: "续10" }), {}, "派活方勾别人的活照常");
  assert.deepEqual(todoDoneDeny({ ...x, from: "done" }), {}, "已完成的再写不拦");
  assert.deepEqual(todoDoneDeny({ ...x, to: "hold" }), {}, "改挂起等验收不拦");
});

test("#2310 #2422 看板: Agent 令牌写 done 一律 403 提示写 needs_verify (负责人与派活方一样), 写 needs_verify 带 PR 链接可以", async () => {
  const t = board();
  const a = await t.grant("小澪");
  assert.equal((await t.post(a.token, { items: [{ id: "self", title: "自己干", state: "doing", who: "小澪" }, { id: "sub", title: "派出去", state: "doing", who: "子 Agent" }] })).status, 200);
  const self = await t.post(a.token, { items: [{ id: "self", state: "done" }] });
  assert.equal(self.status, 403);
  assert.match(JSON.stringify(self.body), /完成要由验收路径写, 请写 needs_verify 并附 PR 链接/);
  assert.equal(t.todos.list(BOARD_GROUP).find((r) => r.title === "自己干")?.state, "doing", "没写进去");
  const pr = "https://github.com/o/r/pull/12";
  assert.equal((await t.post(a.token, { items: [{ id: "self", state: "needs_verify", link: pr }] })).status, 200, "写待验收附 PR 链接可以");
  assert.deepEqual([t.todos.list(BOARD_GROUP).find((r) => r.title === "自己干")?.state, t.todos.list(BOARD_GROUP).find((r) => r.title === "自己干")?.link], ["needs_verify", pr]);
  assert.equal((await t.post(a.token, { items: [{ id: "sub", state: "done" }] })).status, 403, "派活方也不能直接写完成");
  assert.equal(t.todos.list(BOARD_GROUP).find((r) => r.title === "派出去")?.state, "doing");
});

test("#2310 通用 pdata 写 (hxaioa todo done): 负责人 Agent 勾自己的被拒, 主人与别的 Agent 照常", () => {
  const fix = todoPlugin.pdata!.fix!;
  const prev = { channel: G1, title: "修登录", state: "doing", prio: 2, who: "整理员", created: 1, updated: 1 } as TodoBody;
  const next = { ...prev, state: "done" } as TodoBody;
  const at = (who: unknown) => ({ core: {} as never, acct: OWNER_UID, who: who as never });
  const agent = (name: string) => ({ owner: false, key: { id: "k", userId: OWNER_UID, scopes: [], channels: [G1], name } });
  assert.throws(() => fix(prev, next, `${G1}:t1`, at(agent("整理员"))), /落定不等于完成/);
  assert.equal((fix(prev, next, `${G1}:t1`, at(agent("NeKo-PM"))) as TodoBody).state, "done");
  assert.equal((fix(prev, next, `${G1}:t1`, at({ owner: true })) as TodoBody).state, "done");
});
