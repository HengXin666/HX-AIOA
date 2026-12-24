import assert from "node:assert/strict";
import { test } from "node:test";
import { grantLine, scopeOf, setBody } from "../src/ctx-grant.mjs";

// #1241: hxaioa ctx grant set 的参数转成服务端请求体
test("--scope 四种写法转成范围对象, 议题带 #; 写法不对报用法", () => {
  assert.deepEqual(scopeOf("room:100008"), { kind: "room", channel: "100008" });
  assert.deepEqual(scopeOf("room:100008#15218"), { kind: "room", channel: "100008", topic: 15218 });
  assert.deepEqual(scopeOf("project:j:aioa"), { kind: "project", id: "j:aioa" });
  assert.deepEqual(scopeOf("workspace:w:team"), { kind: "workspace", id: "w:team" });
  for (const bad of ["room", "x:1", ":1", "project:"]) assert.throws(() => scopeOf(bad));
});

test("set 只带给了的项, 一项都没给报用法", () => {
  assert.deepEqual(setBody({ name: "临时", perms: "read, send,provision" }), { name: "临时", perms: ["read", "send", "provision"] });
  assert.deepEqual(setBody({ scope: "domain:d:x" }), { scope: { kind: "domain", id: "d:x" } });
  assert.throws(() => setBody({}));
});

test("一行: id 名字 范围 权限", () => {
  assert.equal(grantLine({ id: "ctx_1", name: "临时", scope: { kind: "room", channel: "9", topic: 2 }, perms: ["read", "send"] }), "ctx_1  临时  room:9#2  read,send");
});

test("命令行认得 --scope 与 --perms (0.9.37 修: 0.9.36 报 Unknown option)", async () => {
  const { spawnSync } = await import("node:child_process");
  const main = new URL("../src/main.mjs", import.meta.url).pathname;
  const r = spawnSync(process.execPath, [main, "ctx", "grant", "set", "ctx_x", "--scope", "room:1", "--perms", "read"], { encoding: "utf8", env: { ...process.env, HXAIOA_HOME: "/nonexistent-hxaioa-test" } });
  assert.doesNotMatch(r.stderr, /Unknown option/);
});
