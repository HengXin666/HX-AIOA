import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, LEDGER_RO, ledgerDone, ledgerTitle, ledgerTodoId, type Envelope, type TopicStatus } from "@hx-aioa/protocol";
import { PDataStore } from "../src/plugins/pdata";
import { rowsOf } from "../src/plugins/todo-board-view";
import { ledgerGo, primeLedger } from "../src/plugins/todo-ledger";
import type { TodoSvc } from "../src/plugins/todo-svc";
import { TodoStore } from "../src/plugins/todos";
import { BindingStore, bindingSchema } from "../src/topic/binding-store";
import { memSql } from "./sql";

// #2259 原话即待办: 主人原话的绑定读时现算成待办, 跟着阶段完成; 手动待办照旧, 原话待办不能手动写
const OWNER = "u-owner";
const ROOM = "100008";
const SEQ = 23946;
const TOPIC = 23915;
const TEXT = "@Hark  把待办改成总账自动生成\n要实测";

function world(text = TEXT) {
  const sql = memSql();
  bindingSchema(sql);
  const bindings = new BindingStore(sql);
  const topics = new Map<number, TopicStatus>();
  let reads = 0;
  const msgs = new Map<number, string>([[SEQ, text]]);
  const store = {
    bySeqs: async (seqs: number[]) => {
      reads += seqs.length;
      return seqs.flatMap((s) => (msgs.has(s) ? [{ seq: s, kind: "event", data: { title: msgs.get(s)!.split("\n")[0], summary: msgs.get(s) } } as unknown as Envelope] : []));
    },
  };
  const core = { users: { ownerId: () => OWNER }, chats: { bindings, topics: { get: (id: number) => (topics.has(id) ? { status: topics.get(id) } : null) } }, store };
  const todos = new TodoStore(sql, new PDataStore(sql), () => OWNER, (fn) => fn());
  const svc = { todos, ctx: { core: () => core } } as unknown as TodoSvc;
  const row = async () => (await primeLedger(svc, OWNER), rowsOf(svc, OWNER).find((r) => r.t.id === ledgerTodoId(SEQ)));
  return { bindings, topics, todos, svc, row, reads: () => reads };
}

test("协议: 切点登记, 完成判据与标题", () => {
  assert.equal(AOP_POINTS["todo.ledger.rows"].issue, "#2259");
  assert.equal(ledgerDone("deployed", "改个按钮"), true);
  assert.equal(ledgerDone("deployed", "改完要实测"), false);
  assert.equal(ledgerDone("verified", "改完要实测"), true);
  assert.equal(ledgerDone("merged", "改个按钮"), false);
  assert.equal(ledgerTitle(TEXT, SEQ), "把待办改成总账自动生成 要实测");
  assert.equal(ledgerTitle("", SEQ), `原话 #${SEQ}`);
});

test("派活后原话自动成待办: 群, 标题, 关联与阶段; 不写待办库", async () => {
  const w = world();
  w.bindings.apply(ROOM, SEQ, { kind: "dispatch", agent: "Hark", topic: TOPIC, issue: 2259, at: 1 });
  const r = await w.row();
  assert.ok(r);
  assert.equal(r.grp, ROOM);
  assert.equal(r.t.title, "把待办改成总账自动生成 要实测");
  assert.equal(r.t.state, "open");
  assert.equal(r.t.src, SEQ);
  assert.equal(r.t.topic, TOPIC);
  assert.equal(r.t.lead, `议题#${TOPIC} · #2259 · 已派`);
  assert.equal(w.todos.all(OWNER).length, 0);
  assert.deepEqual(ledgerGo(r.grp, r.t), { go: `#/c/${ROOM}/${SEQ}` });
});

test("状态跟阶段走: 开工进行中, 部署了但原话要实测仍进行中, 实测后完成; 原话只读一次", async () => {
  const w = world();
  w.bindings.apply(ROOM, SEQ, { kind: "dispatch", agent: "Hark", issue: 2259, at: 1 });
  w.bindings.apply(ROOM, SEQ, { kind: "start", agent: "Hark", at: 2 });
  assert.equal((await w.row())!.t.state, "doing");
  w.bindings.applyPr({ action: "merged", number: 2300, url: "https://github.com/o/r/pull/2300", body: "Closes #2259", branch: "x", at: 3 });
  w.bindings.applyDeploy({ title: "feat: x (#2300)", url: "https://github.com/o/r/actions/runs/1", at: 4 });
  const deployed = (await w.row())!;
  assert.equal(deployed.t.state, "doing");
  assert.equal(deployed.t.link, "https://github.com/o/r/actions/runs/1");
  w.bindings.apply(ROOM, SEQ, { kind: "verify", ref: "https://example.com/proof", at: 5 });
  const done = (await w.row())!;
  assert.equal(done.t.state, "done");
  assert.equal(done.t.doneAt, 5);
  assert.equal(w.reads(), 1);
});

test("原话没写实测的, 部署就算完成; 议题放弃算放弃", async () => {
  const w = world("改个按钮");
  w.bindings.apply(ROOM, SEQ, { kind: "dispatch", agent: "Hark", topic: TOPIC, at: 1 });
  w.topics.set(TOPIC, "dropped");
  assert.equal((await w.row())!.t.state, "dropped");
  w.topics.set(TOPIC, "open");
  w.bindings.applyPr({ action: "merged", number: 2300, url: "u", body: "", branch: "hxoa/a-i2259", at: 2 });
  assert.equal((await w.row())!.t.state, "open");
  w.bindings.apply(ROOM, SEQ, { kind: "issue", issue: 2259, at: 3 });
  w.bindings.applyPr({ action: "merged", number: 2300, url: "u", body: "", branch: "hxoa/a-i2259", at: 4 });
  w.bindings.applyDeploy({ title: "feat: x (#2300)", url: "https://github.com/o/r/actions/runs/1", at: 5 });
  assert.equal((await w.row())!.t.state, "done");
});

test("手动待办照旧: 能建能勾, 原话待办不能手动写; 手动行指着同一句原话时不重复出", async () => {
  const w = world();
  w.bindings.apply(ROOM, SEQ, { kind: "dispatch", agent: "Hark", at: 1 });
  assert.equal(w.todos.upsert(ROOM, [{ id: ledgerTodoId(SEQ), state: "done" }], 2, OWNER), LEDGER_RO);
  const made = w.todos.upsert(ROOM, [{ id: "m-1", title: "手动记的" }], 2, OWNER);
  assert.notEqual(typeof made, "string");
  w.todos.upsert(ROOM, [{ id: "m-1", state: "done" }], 3, OWNER);
  await primeLedger(w.svc, OWNER);
  const keys = rowsOf(w.svc, OWNER).map((r) => [r.t.id, r.t.state]);
  assert.deepEqual(keys, [["m-1", "done"], [ledgerTodoId(SEQ), "open"]]);
  w.todos.upsert(ROOM, [{ id: "t-1", title: "整理员记的同一句", src: SEQ }], 4, OWNER);
  assert.equal(await w.row(), undefined);
});

test("不是主人的账号不出原话待办", async () => {
  const w = world();
  w.bindings.apply(ROOM, SEQ, { kind: "dispatch", agent: "Hark", at: 1 });
  assert.deepEqual(await primeLedger(w.svc, "u-member"), []);
  assert.deepEqual(rowsOf(w.svc, "u-member"), []);
});
