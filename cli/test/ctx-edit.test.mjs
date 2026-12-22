// hxaioa edit / ctx edit (#1033 片6): 假服务端测 群密钥与外接令牌两种改法, 越权报错, 参数校验
import assert from "node:assert/strict";
import { test } from "node:test";
import { editedText, pathCtxEdit, pathEdit } from "../src/ctx-edit.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "g1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const EDITED = (seq, text, count = 1) => ({ seq, kind: "event", data: { title: text.split("\n")[0], ...(text.includes("\n") ? { summary: text } : {}) }, edited: { at: 1, count, history: [{ text: "旧", at: 1 }] } });

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("ctx edit: PUT 外接令牌版, 带令牌与 {text}, 打印第几次编辑与新正文", async () => {
  const { srv, dir } = await logged((r) => (r.path === pathCtxEdit(42) && r.method === "PUT" ? { json: EDITED(42, r.body.text, 2) } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "edit", "#42", "收到, 已开 PR"]);
    assert.equal(r.code, 0, r.stderr);
    const req = srv.reqs.at(-1);
    assert.equal(req.path, "/api/v1/ctx/events/seq/42/edit");
    assert.equal(req.headers.authorization, "Bearer hxc_t");
    assert.deepEqual(req.body, { text: "收到, 已开 PR" });
    assert.equal(r.stdout, "已改 #42 (第 2 次编辑)\n收到, 已开 PR\n");
  } finally {
    await srv.close();
  }
});

test("edit (群密钥): PUT /events/seq/:seq/edit 带 key; - 从标准输入读多行; --json 原样", async () => {
  const srv = await fakeServer((r) => (r.path === pathEdit(7) && r.method === "PUT" ? { json: EDITED(7, r.body.text) } : undefined));
  try {
    const r = await run(home(), srv.base, ["edit", "7", "-", "--json"], {}, "第一行\n第二行");
    assert.equal(r.code, 0, r.stderr);
    const req = srv.reqs.at(-1);
    assert.equal(req.path, "/api/v1/events/seq/7/edit");
    assert.equal(req.headers.authorization, "Bearer k-test");
    assert.deepEqual(req.body, { text: "第一行\n第二行" });
    assert.equal(JSON.parse(r.stdout).data.summary, "第一行\n第二行");
  } finally {
    await srv.close();
  }
});

test("越权: 服务端 403 原样报出, 退出码非 0", async () => {
  const { srv, dir } = await logged((r) => (r.path === pathCtxEdit(9) ? { status: 403, json: { error: "只能编辑自己发的消息" } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "edit", "9", "篡改"]);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /只能编辑自己发的消息/);
  } finally {
    await srv.close();
  }
});

test("参数: 缺 seq 或正文不发请求, 给用法", async () => {
  const { srv, dir } = await logged(() => undefined);
  try {
    const n = srv.reqs.length;
    const a = await run(dir, srv.base, ["ctx", "edit", "abc", "x"]);
    assert.notEqual(a.code, 0);
    assert.match(a.stderr, /缺少消息 seq/);
    const b = await run(dir, srv.base, ["ctx", "edit", "3"]);
    assert.match(b.stderr, /缺少新正文/);
    assert.equal(srv.reqs.length, n);
  } finally {
    await srv.close();
  }
});

test("editedText: 没改 (同文) 时直说", () => {
  assert.equal(editedText(5, { data: { title: "早" } }), "已改 #5 (和原文一样, 没改)\n早");
});
