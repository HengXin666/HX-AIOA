import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

test("跨群读记录 (#1868): 不再维护 (at) 索引, 每记一条少写一个索引行", () => {
  const base = memSql();
  const s = new CtxStore(base);
  const idx = base.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ctx_read'").toArray().map((r) => r.name);
  assert.deepEqual(idx, ["ctx_read_task"]);
  s.noteRead("g1", "t", "r2", "read", "", NOW);
  assert.equal(s.reads("g1", "t", NOW - 1, NOW + 1).length, 1);
});

const grantReq = { kind: "local" as const, name: "A", scope: { kind: "room" as const, channel: "r1" }, perms: ["read" as const], ttlMs: 90 * DAY };

test("跨群读记录 (#1868): 按每天记下的 rowid 切点清理, 超过一周的删掉, 一周内的留着", async () => {
  const base = memSql();
  const s = new CtxStore(base);
  const g = (await s.issue("u1", grantReq, NOW - 10 * DAY)).grant.id;
  const count = () => base.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ctx_read").one().n;
  s.noteRead(g, "t", "r2", "read", "", NOW - 9 * DAY);
  s.prune(NOW - 9 * DAY + 1000); // 记下切点 (第一条)
  s.noteRead(g, "t", "r2", "read", "", NOW - 3 * DAY);
  s.prune(NOW - 3 * DAY + 1000); // 第一条还不满一周 (切点 6 天前), 不删
  assert.equal(count(), 2);
  s.noteRead(g, "t", "r2", "read", "", NOW);
  s.prune(NOW); // 9 天前的切点超期: 只删它之前的
  assert.equal(count(), 2);
  assert.deepEqual(s.reads(g, "t", 0, NOW + 1).map((r) => r.at), [NOW - 3 * DAY, NOW]);
  s.prune(NOW + 5 * DAY); // 3 天前那次切点也超期
  assert.deepEqual(s.reads(g, "t", 0, NOW + 5 * DAY).map((r) => r.at), [NOW]);
});
