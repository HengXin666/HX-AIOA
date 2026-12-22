// hxaioa ctx vote (#1033 片8): 假服务端测 发起, 投票 (选项号转下标), 撤回, 看结果; 用法错误与越权报错
import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_POLLS, pathPoll, pollText } from "../src/ctx-vote.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "g1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const U = (id, name) => ({ id, name });
const POLL = { question: "午饭吃什么", multi: false, by: "ctx:ctx_ab12", options: [{ text: "面", users: [U("u1", "小明"), U("ctx:ctx_ab12", "Codex")] }, { text: "饭", users: [] }] };

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("vote create: 问题与选项照发, --multi / --topic 带上; 打印 seq 与结果", async () => {
  const { srv, dir } = await logged((r) => (r.path === PATH_POLLS && r.method === "POST" ? { json: { seq: 50, poll: { ...POLL, multi: true, options: POLL.options.map((o) => ({ ...o, users: [] })) } } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "vote", "create", "g1", "午饭吃什么", "面", "饭", "--multi", "--topic", "#10890"]);
    assert.equal(r.code, 0, r.stderr);
    const req = srv.reqs.at(-1);
    assert.deepEqual(req.body, { room: "g1", question: "午饭吃什么", options: ["面", "饭"], multi: true, topic: 10890 });
    assert.equal(req.headers.authorization, "Bearer hxc_t");
    assert.equal(r.stdout, "已在 g1 发起投票 #50\n#50 投票 (多选): 午饭吃什么  共 0 人投\n1. 面  0 票\n2. 饭  0 票\n");
  } finally {
    await srv.close();
  }
});

test("vote cast: 选项号从 1 起转成下标; --off 发空列表撤回; --json 原样", async () => {
  const { srv, dir } = await logged((r) => (r.path === pathPoll(50) && r.method === "PUT" ? { json: { seq: 50, poll: POLL } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "vote", "cast", "#50", "1"]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(srv.reqs.at(-1).body, { choices: [0] });
    assert.equal(r.stdout, "已在 #50 投 1\n#50 投票: 午饭吃什么  共 2 人投\n1. 面  2 票  小明, 我\n2. 饭  0 票\n");
    await run(dir, srv.base, ["ctx", "vote", "cast", "50", "1,2"]);
    assert.deepEqual(srv.reqs.at(-1).body, { choices: [0, 1] });
    const off = await run(dir, srv.base, ["ctx", "vote", "cast", "50", "--off", "--json"]);
    assert.deepEqual(srv.reqs.at(-1).body, { choices: [] });
    assert.deepEqual(JSON.parse(off.stdout), { seq: 50, poll: POLL });
  } finally {
    await srv.close();
  }
});

test("vote show: GET 结果; 服务端拒绝 (越权) 时退出码非 0 并带服务端的话", async () => {
  const { srv, dir } = await logged((r) => {
    if (r.path === pathPoll(50) && r.method === "GET") return { json: { seq: 50, poll: POLL } };
    if (r.path === pathPoll(51)) return { status: 403, json: { error: "外接令牌缺少 send 权限" } };
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "vote", "show", "50"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^#50 投票: 午饭吃什么 {2}共 2 人投\n/);
    const no = await run(dir, srv.base, ["ctx", "vote", "cast", "51", "2"]);
    assert.notEqual(no.code, 0);
    assert.match(no.stderr, /外接令牌缺少 send 权限/);
  } finally {
    await srv.close();
  }
});

test("用法错误不发请求: 少选项, 坏选项号, 未知操作", async () => {
  const { srv, dir } = await logged(() => undefined);
  try {
    const n = srv.reqs.length;
    for (const args of [["create", "g1", "q", "only"], ["cast", "50", "0"], ["cast", "50"], ["nope"], ["show", "x"]]) {
      const r = await run(dir, srv.base, ["ctx", "vote", ...args]);
      assert.notEqual(r.code, 0, args.join(" "));
      assert.match(r.stderr, /hxaioa ctx vote/);
    }
    assert.equal(srv.reqs.length, n);
  } finally {
    await srv.close();
  }
});

test("pollText: 不是投票直说; 人多写 等 n 人", () => {
  assert.equal(pollText(3, null), "#3 不是投票");
  const many = Array.from({ length: 12 }, (_, i) => U(`x${i}`, `人${i}`));
  assert.match(pollText(3, { question: "q", options: [{ text: "a", users: many }, { text: "b", users: [] }] }), /1\. a {2}12 票 {2}人0, .*人9 等 12 人\n2\. b {2}0 票$/);
});
