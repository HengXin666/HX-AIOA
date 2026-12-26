import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatStore } from "../src/chat-store";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

test("令牌表 (#1887): 不再维护没人查的 (uid) 索引, 旧库唤醒时删掉", () => {
  const base = memSql();
  base.exec("CREATE TABLE IF NOT EXISTS ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
  base.exec("CREATE INDEX IF NOT EXISTS ctx_grant_uid ON ctx_grant (uid)");
  new CtxStore(base);
  const idx = base.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ctx_grant'").toArray().map((r) => r.name);
  assert.ok(!idx.includes("ctx_grant_uid"), String(idx));
});

test("Agent 记忆与交接包 (#1887): 文字没变不写库, updated 留在上次变的时候", () => {
  const sql = memSql();
  const chats = new ChatStore(sql);
  assert.deepEqual(chats.setMemory("handoff:g1", "进度 A", 1_000), { text: "进度 A", updated: 1_000 });
  const again = sql.exec("INSERT INTO agent_memory (who, text, updated) VALUES (?, ?, ?) ON CONFLICT (who) DO UPDATE SET text = excluded.text, updated = excluded.updated WHERE agent_memory.text IS NOT excluded.text RETURNING updated", "handoff:g1", "进度 A", 2_000);
  assert.equal(again.toArray().length, 0, "同文字的 upsert 不改行");
  assert.deepEqual(chats.setMemory("handoff:g1", "进度 A", 3_000), { text: "进度 A", updated: 1_000 });
  assert.deepEqual(chats.memory("handoff:g1"), { text: "进度 A", updated: 1_000 });
  assert.deepEqual(chats.setMemory("handoff:g1", "进度 B", 4_000), { text: "进度 B", updated: 4_000 });
  assert.deepEqual(chats.memory("handoff:g1"), { text: "进度 B", updated: 4_000 });
  assert.deepEqual(chats.setMemory("handoff:g1", "", 5_000), { text: "", updated: 0 });
  assert.deepEqual(chats.memory("handoff:g1"), { text: "", updated: 0 });
});
