import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// 共享上下文 (#2127): 第一次全文, 没变沿用 (带 have, 不拿正文), 改了只打印增删行; 每次装完回执带方式
process.env.HXAIOA_HOME = mkdtempSync(join(tmpdir(), "hxaioa-ctx-"));
const { context, lineDiff, contextText } = await import("../src/ctx-context.mjs");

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
