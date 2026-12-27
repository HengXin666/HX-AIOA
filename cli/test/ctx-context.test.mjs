import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// 共享上下文 (#2127): 第一次全文, 没变沿用 (带 have, 不拿正文), 改了只打印增删行; 每次装完回执带方式
process.env.HXAIOA_HOME = mkdtempSync(join(tmpdir(), "hxaioa-ctx-"));
const { chatRoute, context, contextPrefix, contextText, ctxRoute, lineDiff, stampOf } = await import("../src/ctx-context.mjs");

test("增删行与打印", () => {
  assert.deepEqual(lineDiff("a\nb\n", "a\nc\n"), { added: ["c"], removed: ["b"] });
  assert.match(contextText("g", { rev: 0, sha: "" }, "full"), /还没有共享上下文/);
  assert.match(contextText("g", { rev: 2, sha: "ab" }, "delta", { added: ["x"], removed: ["y"] }), /\+ x\n- y/);
});

test("全文 → 沿用 → 增量, 每次回执", async () => {
  const server = { sha: "s1", rev: 1, text: "## 能做\n- 读\n" };
  const calls = [];
  const call = async (_cfg, method, path, body) => {
    calls.push([method, path, body]);
    if (method === "POST") return { ok: true, current: true, changed: true };
    const have = new URL(path, "http://x").searchParams.get("have");
    return have === server.sha ? { room: "g", rev: server.rev, sha: server.sha, same: true } : { room: "g", ...server, same: false, sections: [] };
  };
  const logs = [];
  const write = process.stdout.write;
  process.stdout.write = (s) => (logs.push(String(s)), true);
  try {
    await context(call, {}, {}, ["g"], "default");
    await context(call, {}, {}, ["g"], "default");
    Object.assign(server, { sha: "s2", rev: 2, text: "## 能做\n- 写\n" });
    await context(call, {}, {}, ["g"], "default");
  } finally {
    process.stdout.write = write;
  }
  assert.match(logs[0], /全文[\s\S]*- 读/);
  assert.match(logs[1], /沿用/);
  assert.match(logs[2], /\+ - 写\n- - 读/);
  assert.deepEqual(calls.filter(([m]) => m === "POST").map(([, , b]) => b.mode), ["full", "same", "delta"]);
  assert.ok(calls[2][1].includes("have=s1"));
});

// 收活自动装载 (#2172): 触发包戳与本地缓存同一版时不发请求; 变了前置增删行; 群路由 (next) 同一套缓存与回执
test("触发包戳: 文本取 shared= 行, json 取 shared 字段", () => {
  assert.deepEqual(stampOf("cursor=9\nshared=v3.0a1b2c3d 本群有共享上下文"), { rev: 3, sha: "0a1b2c3d" });
  assert.deepEqual(stampOf({ shared: { rev: 1, sha: "x" } }), { rev: 1, sha: "x" });
  assert.equal(stampOf("cursor=9\n## 触发"), null);
});

test("contextPrefix: 首次全文, 同戳不发请求, 新戳给增删行, 404 当没有", async () => {
  const server = { sha: "a1", rev: 1, text: "## 能做\n- 读\n" };
  const calls = [];
  const call = async (_cfg, method, path, body) => {
    calls.push([method, path, body]);
    if (method === "POST") return { ok: true };
    const have = new URL(path, "http://x").searchParams.get("have");
    return have === server.sha ? { room: "h", rev: server.rev, sha: server.sha, same: true } : { room: "h", ...server, same: false };
  };
  const route = ctxRoute(call, {}, "h");
  assert.match(await contextPrefix(route, "h", "auto", { rev: 1, sha: "a1" }), /全文[\s\S]*- 读/);
  const n = calls.length;
  assert.match(await contextPrefix(route, "h", "auto", { rev: 1, sha: "a1" }), /沿用/);
  assert.equal(calls.length, n, "同戳不发请求");
  Object.assign(server, { sha: "b2", rev: 2, text: "## 能做\n- 写\n" });
  assert.match(await contextPrefix(route, "h", "auto", { rev: 2, sha: "b2" }), /有更新[\s\S]*\+ - 写\n- - 读/);
  const gone = async () => {
    throw Object.assign(new Error("路径不存在"), { status: 404 });
  };
  assert.equal(await contextPrefix(ctxRoute(gone, {}, "z"), "z", "auto", null), "");
});

test("群路由: 读群资料的生效版, 本地比指纹判沿用, 回执走群路由", async () => {
  const view = { rev: 1, sha: "c3", text: "## 交付\n- PR\n" };
  const calls = [];
  const call = async (_cfg, method, path, body) => (calls.push([method, path, body]), method === "POST" ? { ok: true } : view);
  const route = chatRoute(call, {}, "群 A");
  assert.match(await contextPrefix(route, "群 A", "key", null), /全文[\s\S]*- PR/);
  assert.match(await contextPrefix(route, "群 A", "key", null), /沿用/);
  assert.deepEqual(calls.filter(([m]) => m === "POST").map(([, p, b]) => [p, b.mode]), [
    ["/api/v1/chats/%E7%BE%A4%20A/context/ack", "full"],
    ["/api/v1/chats/%E7%BE%A4%20A/context/ack", "same"],
  ]);
});
