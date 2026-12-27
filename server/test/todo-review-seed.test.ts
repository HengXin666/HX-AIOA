import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

// 存量评审件 (#2025, 决策包 #1818): 四件按真实状态种进 UI/UX产研大群, 只种一次, 先合后审照实标, 不当已批准
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { seedReviews } = await import("../src/plugins/todo-review-seed");

const ME = "u_heng";
const ROOM = "100008";
const NOW = Date.UTC(2026, 11, 27, 6, 0);
const title = (t: string | undefined) => (room: string) => (room === ROOM ? t : undefined);

function setup() {
  const sql = memSql();
  return { sql, todos: new TodoStore(sql, new PDataStore(sql), () => ME, (fn) => fn()) };
}

test("存量四件: 种进 100008, 都是待评审, 负责人与先合后审照实, 只种一次", () => {
  const { sql, todos } = setup();
  assert.equal(seedReviews(sql, todos, title("UI/UX产研大群"), ME, NOW), 4);
  const by = new Map(todos.list(ROOM, ME).map((t) => [t.issue, t]));
  for (const n of [1736, 1737, 1739, 1780]) {
    const t = by.get(n)!;
    assert.equal(t.repo, "HengXin666/HX-AIOA");
    assert.equal(t.review?.st, "pending", `#${n} 待评审`);
    assert.ok(t.review!.art.length > 0 && t.review!.from[0]!.text.length > 0, `#${n} 带图与原话`);
    assert.ok(!t.review!.log.some((l) => l.to === "approved"), `#${n} 不当已批准`);
    assert.notEqual(t.state, "done");
  }
  assert.match(by.get(1736)!.review!.flag ?? "", /先合后审, PR #1830 去留待主人拍板.*PR #1830 未等点头合入.*不动 #1830/);
  assert.equal(by.get(1737)!.who, "网关开发-小缓");
  assert.equal(by.get(1737)!.review!.owner, "网关开发-小缓");
  assert.equal(by.get(1739)!.who, "agent-9");
  assert.equal(by.get(1739)!.review!.owner, "agent-9");
  assert.match(by.get(1780)!.review!.flag ?? "", /先合后审, PR #1836 去留待主人拍板.*不动 #1836/);
  assert.ok(Number.isFinite(by.get(1780)!.review!.log[0]!.at));
  // 再唤醒不重种, 主人改过的也不覆盖
  assert.equal(seedReviews(sql, todos, title("UI/UX产研大群"), ME, NOW + 1), 0);
  assert.equal(todos.list(ROOM, ME).length, 4);
});

test("别的部署 (没有这个群或同 id 不同名) 什么都不种, 也不再试", () => {
  const a = setup();
  assert.equal(seedReviews(a.sql, a.todos, title(undefined), ME, NOW), 0);
  assert.equal(a.todos.all(ME).length, 0);
  const b = setup();
  assert.equal(seedReviews(b.sql, b.todos, title("别的群"), ME, NOW), 0);
  assert.equal(seedReviews(b.sql, b.todos, title("UI/UX产研大群"), ME, NOW), 0);
  assert.equal(b.todos.all(ME).length, 0);
});

test("群里已有同 issue 的待办: 评审挂到那一条, 不另建", () => {
  const { sql, todos } = setup();
  assert.notEqual(typeof todos.upsert(ROOM, [{ id: "t1", title: "活动页", repo: "HengXin666/HX-AIOA", issue: 1739 }], NOW, ME), "string");
  assert.equal(seedReviews(sql, todos, title("UI/UX产研大群"), ME, NOW), 4);
  const ts = todos.list(ROOM, ME).filter((t) => t.issue === 1739);
  assert.equal(ts.length, 1);
  assert.equal(ts[0]!.id, "t1");
  assert.equal(ts[0]!.review?.st, "pending");
});
