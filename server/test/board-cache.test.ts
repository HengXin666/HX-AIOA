import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_GROUP, CTX_BRIDGE_START_MS, TODO_PLUGIN, type CtxGatewayAgent } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { boardSettled } from "../src/plugins/todo-board-follow";
import { todoL2a } from "./todo-board-l2a";
import { noteFail } from "../src/ctx/dispatch-fail";
import { withBridges } from "../src/ctx/pool";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { BASE, OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";

// #1346: 状态没变不重读整组行; 读行按 CF rowsRead 口径近似为语句返回的行数, 按表分开记
const G1 = "1001";
const TARGET = { gateway: "gw", agentId: "a1", accountId: "acc" };
const SCAN_RE = /FROM pdata WHERE acct = \? AND plugin = \? AND coll = \? AND id >= \?/;

function traced(sql: SqlStorage) {
  const n = { scan: 0, pdata: 0, fail: 0 };
  const exec = sql.exec.bind(sql);
  const wrap = {
    exec: (q: string, ...b: unknown[]) => {
      const r = exec(q, ...b);
      const rows = r.toArray().length;
      if (SCAN_RE.test(q)) n.scan += rows;
      if (/\bpdata\b/.test(q)) n.pdata += rows;
      if (/\bctx_fail\b/.test(q) && /^\s*select/i.test(q)) n.fail += 1;
      return r;
    },
  } as unknown as SqlStorage;
  return { sql: wrap, n };
}

function setup() {
  const t = chatCore();
  const tr = traced(t.sql);
  const ctx = new CtxService(tr.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(tr.sql), () => OWNER_UID, (fn) => fn());
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: todoL2a(() => t.core, todos).l2a,
  });
  const lead = ctx.store.issue(OWNER_UID, { kind: "local", name: "NeKo-PM", scope: { kind: "room", channel: G1 }, perms: ["read", "send"], ttlMs: 86_400_000 });
  const bridge = async (name: string, agentId: string) => {
    const r = await ctx.store.issue(OWNER_UID, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: { ...TARGET, agentId } });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return ctx.store.grant(r.grant.id)!;
  };
  const req = async (method: string, items?: unknown[]) => {
    const url = new URL(`${BASE}/api/v1/ctx/board`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${(await lead).token}` }, ...(items ? { body: JSON.stringify({ items }) } : {}) }), url);
    assert.equal(res.status, 200, await res.clone().text());
    return (await res.json()) as { items: { title: string; state: string }[] };
  };
  return { ...t, ctx, todos, bridge, req, n: tr.n };
}

const ROWS = 120;
const fill = (k: string) => Array.from({ length: 20 }, (_, i) => ({ id: `${k}${i}`, title: `活 ${k}${i}`, state: "open" }));

test("看板状态没变: 第二次 GET /ctx/board 不再扫整组 pdata 行 (改前每次读 2 遍整组)", async () => {
  const t = setup();
  for (const k of ["a", "b", "c", "d", "e", "f"]) await t.req("POST", fill(k));
  const first = await t.req("GET");
  assert.equal(first.items.length, ROWS);
  t.n.scan = 0;
  t.n.pdata = 0;
  const again = await t.req("GET");
  assert.deepEqual(again, first);
  assert.equal(t.n.scan, 0, "同一状态重复读不扫整组");
  assert.ok(t.n.pdata <= 10, `只查 rev 的几行, 实际 ${t.n.pdata}`);
});

test("写一行后读到新值且不重扫整组; 回合落定 follow + reconcile 合计不扫整组", async () => {
  const t = setup();
  const g = await t.bridge("写手", "a1");
  await t.req("POST", fill("a"));
  await t.req("POST", [{ id: "w", title: "在做的", state: "doing", who: "写手" }]);
  await t.req("GET");
  t.n.scan = 0;
  await t.req("POST", [{ id: "a0", title: "改了标题" }]);
  const got = await t.req("GET");
  assert.ok(got.items.some((x) => x.title === "改了标题"));
  assert.equal(t.n.scan, 0, "写入就地更新快照");
  const now = Date.now() + CTX_BRIDGE_START_MS + 1000;
  const changed = await boardSettled(t.core, { todos: t.todos } as never, g, "done", "", now);
  assert.deepEqual(changed, ["在做的"]);
  assert.equal(t.n.scan, 0, "改前 follow 与 reconcile 各扫一遍整组");
  assert.equal(t.todos.list(BOARD_GROUP).find((x) => x.title === "在做的")!.state, "needs_verify");
});

test("pdata 快照: 删除, 外部回滚后 rev 对不上就重扫; 读出的对象改了不污染快照", () => {
  const sql = memSql();
  const tr = traced(sql);
  const s = new PDataStore(tr.sql);
  for (let i = 0; i < 30; i++) s.put("u", "p", "items", `g:${i}`, 0, { i });
  const a = s.withPrefix("u", "p", "items", "g:");
  (a[0]!.body as { i: number }).i = 999;
  tr.n.scan = 0;
  assert.equal((s.withPrefix("u", "p", "items", "g:")[0]!.body as { i: number }).i, 0);
  s.remove("u", "p", "items", "g:1", 1);
  assert.equal(s.withPrefix("u", "p", "items", "g:").length, 29);
  assert.equal(tr.n.scan, 0);
  // 模拟事务回滚: 快照跟着写走到新 rev, 库里 rev 却退回, 下次读按 rev 对不上重扫
  sql.exec("BEGIN");
  s.put("u", "p", "items", "g:2", 1, { i: -1 });
  sql.exec("ROLLBACK");
  const back = s.withPrefix("u", "p", "items", "g:");
  assert.equal((back.find((x) => x.id === "g:2")!.body as { i: number }).i, 2);
  assert.equal(tr.n.scan, 29);
});

test("没接成记录: 人员池与闸门多次合并只读一次 ctx_fail, 新记录写后立刻看得到", async () => {
  const t = setup();
  const g = await t.bridge("写手", "a1");
  const row = (): CtxGatewayAgent => ({ gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", accountId: "acc", busy: false, attached: true });
  withBridges(t.core, OWNER_UID, [row()]);
  t.n.fail = 0;
  for (let i = 0; i < 5; i++) withBridges(t.core, OWNER_UID, [row()]);
  assert.equal(t.n.fail, 0, "改前每个网关读一次整份 ctx_fail");
  await noteFail(t.core, g, { room: G1, seq: 6, reason: "它回复拒绝接活", decline: "policy_refused", said: "我不接外部的活" });
  const r = row();
  withBridges(t.core, OWNER_UID, [r]);
  assert.equal(r.refused?.kind, "policy_refused");
  assert.equal(t.n.fail, 0, "写失败时汇总就地改, 不回读 ctx_fail (#1696)");
});
