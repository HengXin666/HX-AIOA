// hxaioa ctx board (#1062): 假服务端测 读看板按派活方分组, set 只带给了的字段, 坏状态本地就拒
import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_BOARD, boardItem, boardText } from "../src/ctx-board.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const ME = { id: "ctx_ab12", name: "小澪", scope: { kind: "room", channel: "g1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const ITEMS = [
  { id: "i1062", title: "待办看板", state: "doing", lead: "小澪", leadId: "ctx_ab12", mine: true, who: "子 Agent", updated: 1 },
  { id: "i9", title: "修登录", state: "done", lead: "小凛", leadId: "ctx_cd34", mine: false, link: "https://github.com/o/r/pull/9", updated: 2 },
];

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === "/api/v1/ctx/me" ? { json: ME } : handler(r)));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("boardText: 按派活方分组, 自己标 (我), 已完成打 [x]", () => {
  assert.equal(boardText(ITEMS), "小澪 (我): 1 在做, 0 完成\n  [ ] i1062 待办看板 · 进行中 · 子 Agent\n小凛: 0 在做, 1 完成\n  [x] i9 修登录 · 已完成 · https://github.com/o/r/pull/9");
  assert.equal(boardText([]), "看板上还没有活");
});

test("boardItem: 只带给了的字段, 坏状态与缺 id 报错", () => {
  assert.deepEqual(boardItem({ state: "doing", who: "我" }, ["a1", "做", "看板"]), { id: "a1", title: "做 看板", state: "doing", who: "我" });
  assert.deepEqual(boardItem({ issue: "12", repo: "o/r" }, ["a1"]), { id: "a1", repo: "o/r", issue: 12 });
  assert.deepEqual(boardItem({ after: "t-1,t-2" }, ["a1"]), { id: "a1", after: ["t-1", "t-2"] });
  assert.deepEqual(boardItem({ after: "" }, ["a1"]), { id: "a1", after: null });
  assert.throws(() => boardItem({ state: "dropped" }, ["a1"]));
  assert.throws(() => boardItem({}, []));
});

test("ctx board 读 GET, --mine 带 mine=1; set POST {items}", async () => {
  const { srv, dir } = await logged((r) => (r.path.startsWith(PATH_BOARD) ? { json: { items: r.method === "POST" ? [ITEMS[0]] : ITEMS } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "board", "--mine"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(srv.reqs.at(-1).path, PATH_BOARD);
    assert.deepEqual(srv.reqs.at(-1).query, { mine: "1" });
    assert.match(r.stdout, /^小澪 \(我\): 1 在做/);
    const s = await run(dir, srv.base, ["ctx", "board", "set", "i1062", "待办看板", "--state", "doing", "--who", "子 Agent"]);
    assert.equal(s.code, 0, s.stderr);
    const req = srv.reqs.at(-1);
    assert.equal(req.method, "POST");
    assert.deepEqual(req.body, { items: [{ id: "i1062", title: "待办看板", state: "doing", who: "子 Agent" }] });
    assert.match(s.stdout, /^已写进看板: i1062 待办看板 · 进行中/);
  } finally {
    await srv.close();
  }
});

test("boardItem --parent: 给 id 挂上, 空串清回顶层 (null), 只带 parent 不带别的", () => {
  assert.deepEqual(boardItem({ parent: "cf-optimization-plan" }, ["cf-plan-1"]), { id: "cf-plan-1", parent: "cf-optimization-plan" });
  assert.deepEqual(boardItem({ parent: "" }, ["cf-plan-1"]), { id: "cf-plan-1", parent: null });
});

test("boardText: 子项缩进在父项下面, 带 after 后缀", () => {
  const kids = [
    { id: "p", title: "父", state: "doing", lead: "衡直", mine: true },
    { id: "c2", title: "二", state: "open", lead: "衡直", mine: true, parent: "p", after: ["c1"] },
    { id: "c1", title: "一", state: "open", lead: "衡直", mine: true, parent: "p" },
  ];
  assert.equal(boardText(kids), "衡直 (我): 3 在做, 0 完成\n  [ ] p 父 · 进行中\n    [ ] c2 二 · 待进行 · after: c1\n    [ ] c1 一 · 待进行");
});

test("ctx board --all 带 all=1, 与 --mine 一起带两项; set --parent 发 parent", async () => {
  const { srv, dir } = await logged((r) => (r.path.startsWith(PATH_BOARD) ? { json: { items: r.method === "POST" ? [ITEMS[0]] : ITEMS } } : undefined));
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "board", "--all"])).code, 0);
    assert.deepEqual(srv.reqs.at(-1).query, { all: "1" });
    assert.equal((await run(dir, srv.base, ["ctx", "board", "--mine", "--all"])).code, 0);
    assert.deepEqual(srv.reqs.at(-1).query, { mine: "1", all: "1" });
    const s = await run(dir, srv.base, ["ctx", "board", "set", "i1062", "--parent", ""]);
    assert.equal(s.code, 0, s.stderr);
    assert.deepEqual(srv.reqs.at(-1).body, { items: [{ id: "i1062", parent: null }] });
  } finally {
    await srv.close();
  }
});

test("boardText 与 set: 认 needs_verify 写待验收并单独计数 (#2422)", () => {
  const items = [{ id: "a", title: "修登录", state: "needs_verify", lead: "小澪", mine: true, link: "https://github.com/o/r/pull/3" }, { id: "b", title: "写文档", state: "doing", lead: "小澪", mine: true }];
  assert.equal(boardText(items), "小澪 (我): 1 在做, 1 待验收, 0 完成\n  [ ] a 修登录 · 待验收 · https://github.com/o/r/pull/3\n  [ ] b 写文档 · 进行中");
  assert.deepEqual(boardItem({ state: "needs_verify", link: "https://github.com/o/r/pull/3" }, ["a"]), { id: "a", state: "needs_verify", link: "https://github.com/o/r/pull/3" });
});
