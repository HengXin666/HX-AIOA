import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceArg, sayBody, threadCmd } from "../src/ctx-thread.mjs";

// #2425 ctx thread: 证据与各种类的正文, 旧的 thread <seq> 照旧, 信箱空时挂全局流等 @ 我再取
const P = { server: "https://x", key: "hxc_k", id: "g1" };

test("证据: 种类:引用, test 带 #退出码, url 同时记 url; 种类不对报用法", () => {
  assert.deepEqual(evidenceArg(["pr:https://github.com/o/r/pull/1", "test:node --test x.mjs#0"]), [
    { kind: "pr", ref: "https://github.com/o/r/pull/1", url: "https://github.com/o/r/pull/1" },
    { kind: "test", ref: "node --test x.mjs", exit: 0 },
  ]);
  assert.throws(() => evidenceArg(["log:x"]), /种类只能是/);
});

test("say 正文: ack 写 restate, answer / accept / reject 要 --re, result 带证据", () => {
  assert.deepEqual(sayBody("ack", "复述", {}), { kind: "ack", restate: "复述" });
  assert.deepEqual(sayBody("answer", "是", { re: "3", cid: "c" }), { kind: "answer", re: 3, text: "是", cid: "c" });
  assert.deepEqual(sayBody("reject", "没测", { re: "#5" }), { kind: "reject", re: 5, why: "没测" });
  assert.deepEqual(sayBody("result", "好了", { evidence: ["commit:abc"] }), { kind: "result", text: "好了", evidence: [{ kind: "commit", ref: "abc" }] });
  assert.throws(() => sayBody("accept", undefined, {}), /--re/);
  assert.throws(() => sayBody("request", "x", {}), /种类只能是/);
});

test("thread <seq> 交回旧的看上下文; inbox 空时挂全局流等 @ 我, 来了再取一次", async () => {
  let legacy;
  await threadCmd(P, {}, ["42"], async (_p, _v, a) => (legacy = a));
  assert.deepEqual(legacy, ["42"]);
  const calls = [];
  let waited;
  const boxes = [{ entries: [], more: false }, { entries: [{ thread: "t1", seq: 3, kind: "question", from: "g2", text: "在吗", mode: "consult", topic: 7, peer: "Hark" }], more: false }];
  const io = { call: async (_p, m, path) => (calls.push(`${m} ${path}`), boxes.shift()), wait: async (_p, o) => ((waited = o), { events: [] }) };
  const outs = [];
  const write = process.stdout.write;
  process.stdout.write = (s) => (outs.push(s), true);
  try {
    await threadCmd(P, { wait: "30" }, ["inbox"], null, io);
  } finally {
    process.stdout.write = write;
  }
  assert.deepEqual(calls, ["POST /api/v1/ctx/threads/inbox", "POST /api/v1/ctx/threads/inbox"]);
  assert.deepEqual(waited.filters, { mention: "1" }, "等待走全局流推送, 只要 @ 我");
  assert.ok(waited.pick({ mentionsMe: true }) && !waited.pick({ mentionsMe: false }));
  assert.match(outs.join(""), /\[t1 · consult · 议题 #7\] #3 question g2 \(Hark\): 在吗/);
});
