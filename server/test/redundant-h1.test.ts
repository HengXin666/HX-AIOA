import assert from "node:assert/strict";
import { test } from "node:test";
import { BgmStore, prefixEnd } from "../src/bgm/store";
import { memSql } from "./sql";

// #1144 H 第一批: bgm 缓存按主键区间清; 全仓不再用 INSERT OR REPLACE (先删后插, 每次多一行写)
const T = { link: "b_link", state: "b_state", cache: "b_cache", pending: "b_pending", want: "b_want", review: "b_review" };

test("bgm 缓存清理: 只删这个前缀下过期的, 别的前缀与没过期的不动; 区间上界是末字符加一", () => {
  assert.equal(prefixEnd("s:"), "s;");
  assert.equal(prefixEnd("rel:"), "rel;");
  const s = new BgmStore(memSql(), T);
  for (const [k, at] of [["s:20:0:a", 1], ["s:20:0:b", 100], ["s;x", 1], ["r:1", 1], ["rel:1", 1], ["S:20:0:c", 1]] as const) s.putCache(k, "", at, "{}");
  assert.equal(s.prune("s:", 50), 1);
  assert.equal(s.cached("s:20:0:a"), null);
  for (const k of ["s:20:0:b", "s;x", "r:1", "rel:1", "S:20:0:c"]) assert.ok(s.cached(k), k);
  assert.equal(s.prune("r:", 50), 1);
  assert.ok(s.cached("rel:1"), "r: 不连带 rel:");
});

test("同一键再写是原地更新: 值换成新的, 只留一行", () => {
  const s = new BgmStore(memSql(), T);
  s.putCache("d:1", "", 1, "old");
  s.putCache("d:1", "", 2, "new");
  assert.deepEqual({ ...s.cached("d:1") }, { at: 2, body: "new" });
});

test("仓内 server/src 没有 INSERT OR REPLACE", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const root = new URL("../src/", import.meta.url).pathname;
  const hits = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && /INSERT OR REPLACE INTO/.test(readFileSync(root + f, "utf8")));
  assert.deepEqual(hits, []);
});
