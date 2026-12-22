// hxaioa ctx await (#998 切片3): 派活后挂起等回复, 别人一回就打印退出
import assert from "node:assert/strict";
import { test } from "node:test";
import { awaitReply } from "../src/ctx-await.mjs";
import { ApiError } from "../src/http.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "调度", scope: { kind: "workspace", id: "w:1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const msg = (seq, name, text, from = `u:${name}`) => ({ seq, ts: seq, room: "g1", from, name, kind: "text", text });
const SELF = (seq) => msg(seq, "调度", "@白泽 做 A", "ctx:ctx_ab12");

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

test("ctx await 群: 跳过自己的, 别人一回就打印并退出 0, 游标跟着往后读", async () => {
  let n = 0;
  const { srv, dir } = await logged((r) => {
    if (r.path !== `${CTX}/messages`) return undefined;
    return { json: { room: "g1", head: 9, messages: ++n === 1 ? [SELF(5001), SELF(5002)] : [msg(5003, "白泽", "收到, 在做")] } };
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--interval", "1", "--timeout", "20"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "#5003 白泽: 收到, 在做\n");
    const reads = srv.reqs.filter((q) => q.path === `${CTX}/messages`);
    assert.deepEqual(reads.map((q) => q.query.anchor), ["5001", "5002"]);
    assert.equal(reads[0].query.room, "g1");
    assert.equal(reads[0].query.format, "json");
  } finally {
    await srv.close();
  }
});

test("ctx await --topic --from: 读议题, 只认指定的人, --json 每行一条", async () => {
  const { srv, dir } = await logged((r) => (r.path === `${CTX}/topics/12` ? { json: { topic: { id: 12 }, messages: [msg(4990, "白泽", "旧的"), msg(5003, "路人", "插一句"), msg(5004, "白泽", "做完了")] } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--topic", "12", "--from", "白泽", "--json"]);
    assert.equal(r.code, 0, r.stderr);
    const lines = r.stdout.trim().split("\n").map((s) => JSON.parse(s));
    assert.deepEqual(lines.map((m) => m.seq), [5004]);
  } finally {
    await srv.close();
  }
});

test("ctx await 到点没人回退出 2 并给出接着等的命令; 看不到群退出 1", async () => {
  const { srv, dir } = await logged((r) => {
    if (r.path !== `${CTX}/messages`) return undefined;
    if (r.query.room === "nope") return { status: 404, json: { error: "没有这个群" } };
    return { json: { room: "g1", head: 9, messages: [SELF(5001), SELF(5006)] } };
  });
  try {
    const idle = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--interval", "1", "--timeout", "2"]);
    assert.equal(idle.code, 2, idle.stderr);
    assert.equal(idle.stdout, "");
    assert.match(idle.stderr, /hxaioa ctx await g1 --after 5006/);
    const denied = await run(dir, srv.base, ["ctx", "await", "nope", "--after", "5001", "--timeout", "5"]);
    assert.equal(denied.code, 1);
    assert.match(denied.stderr, /没有这个群/);
    const bad = await run(dir, srv.base, ["ctx", "await", "g1"]);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /--after/);
  } finally {
    await srv.close();
  }
});

test("ctx await 断网不退出: 退避后从原游标接着读, 不漏不重", async () => {
  const anchors = [];
  let n = 0;
  const call = async (p, method, path) => {
    if (path.endsWith("/me")) return ME;
    anchors.push(new URL(path, "http://x").searchParams.get("anchor"));
    if (++n === 1) throw new ApiError(0, "连不上服务端: fetch failed");
    return { messages: [SELF(5001), msg(5002, "白泽", "好")] };
  };
  const outs = [];
  const notes = [];
  const code = await awaitReply({ server: "http://x", key: "k" }, { after: "5001", interval: "1", timeout: "10" }, ["g1"], { call, out: (s) => outs.push(s), note: (s) => notes.push(s) });
  assert.equal(code, 0);
  assert.deepEqual(outs, ["#5002 白泽: 好\n"]);
  assert.deepEqual(anchors, ["5001", "5001"]);
  assert.ok(notes.some((s) => /读取失败 .*1 秒后重试/.test(s)), notes.join("\n"));
});
