// hxaioa ctx register / handoff (#877): 自助接入后新令牌换进本档 (或 --save 的档); 交接包看与只改给了的段
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";
import { join } from "node:path";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_reg", name: "接人员", scope: { kind: "room", channel: "1" }, perms: ["read", "register"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const REG = { grant: { id: "ctx_new", name: "写手", scope: { kind: "room", channel: "1" }, perms: ["read"] }, token: "hxc_child", group: { project: "HX-AIOA", purpose: "写文档", account: "hark-02" } };
let saved = { progress: "", conclusions: "", todos: "", memory: "", updated: 0 };

async function logged() {
  const srv = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.method === "POST" && r.path === `${CTX}/register`) return { json: REG };
    if (r.path === `${CTX}/handoff`) return { json: r.method === "PUT" ? (saved = { ...saved, ...r.body, updated: 1_797_000_000_000 }) : saved };
    return undefined;
  });
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_reg"]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

test("ctx register: 自报字段进请求体, 新令牌默认换进本档, --save 存别的档", async () => {
  const { srv, dir } = await logged();
  try {
    const keep = await run(dir, srv.base, ["ctx", "register", "--name", "写手", "--purpose", "写文档", "--project", "HX-AIOA", "--account", "hark-02", "--save", "child"]);
    assert.equal(keep.code, 0, keep.stderr);
    assert.deepEqual(srv.reqs.find((r) => r.path === `${CTX}/register`).body, { name: "写手", purpose: "写文档", project: "HX-AIOA", account: "hark-02" });
    assert.match(keep.stdout, /已接入: 写手 \(ctx:ctx_new\), 分组 HX-AIOA · 写文档 · hark-02/);
    let cfg = readJsonFile(join(dir, "ctx.json"));
    assert.equal(cfg.profiles.default.token, "hxc_reg", "--save 时本档不动");
    assert.equal(cfg.profiles.child.token, "hxc_child");
    const self = await run(dir, srv.base, ["ctx", "register", "--name", "写手"]);
    assert.equal(self.code, 0, self.stderr);
    cfg = readJsonFile(join(dir, "ctx.json"));
    assert.equal(cfg.profiles.default.token, "hxc_child", "默认换进本档");
    const bad = await run(dir, srv.base, ["ctx", "register"]);
    assert.equal(bad.code, 1);
  } finally {
    await srv.close();
  }
});

test("ctx handoff: 空包有提示; set 只发给了的段; 再看按段列出", async () => {
  const { srv, dir } = await logged();
  try {
    const empty = await run(dir, srv.base, ["ctx", "handoff"]);
    assert.match(empty.stdout, /交接包是空的/);
    const set = await run(dir, srv.base, ["ctx", "handoff", "set", "--progress", "做到第 3 步", "--todos", "补单测"]);
    assert.equal(set.code, 0, set.stderr);
    assert.deepEqual(srv.reqs.find((r) => r.method === "PUT").body, { progress: "做到第 3 步", todos: "补单测" });
    const show = await run(dir, srv.base, ["ctx", "handoff"]);
    assert.match(show.stdout, /## 当前进度\n做到第 3 步\n\n## 待办\n补单测/);
    const none = await run(dir, srv.base, ["ctx", "handoff", "set"]);
    assert.equal(none.code, 1);
  } finally {
    await srv.close();
  }
});
