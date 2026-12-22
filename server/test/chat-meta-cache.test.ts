import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatStore } from "../src/chat-store";
import { memSql } from "./sql";

// 数整表读 chat_meta 的次数 (#1000): 每次是 C 行 DO 行读取
function counted() {
  const sql = memSql();
  let scans = 0;
  const wrapped = { exec: (q: string, ...b: unknown[]) => (/^SELECT channel, body FROM chat_meta$/.test(q.trim()) && scans++, sql.exec(q, ...b)) } as unknown as SqlStorage;
  return { sql, store: new ChatStore(wrapped), scans: () => scans };
}

test("群资料 (#1000): 唤醒后只全表读一次, 写入, 改资料, 删行后 chats / chat 即时一致, 与重新读库相同", () => {
  const t = counted();
  t.store.replaceChat({ channel: "1001", title: "一", updated: 1 });
  t.store.replaceChat({ channel: "1002", title: "二", updated: 1 });
  assert.deepEqual(t.store.chats().map((m) => m.channel), ["1001", "1002"]);
  t.store.chats();
  t.store.chats();
  assert.equal(t.scans(), 1);
  t.store.patchChat("1001", { title: "改" }, 2);
  t.store.replaceChat({ channel: "1003", updated: 3 });
  t.store.dropChat("1002");
  assert.equal(t.store.chat("1001")?.title, "改");
  assert.equal(t.store.chat("1002"), null);
  assert.deepEqual(t.store.chats(), new ChatStore(t.sql).chats());
  assert.equal(t.scans(), 1);
});

test("群资料 (#1000): 调用方改了 chats / chat 返回的对象, 不影响缓存", () => {
  const t = counted();
  t.store.replaceChat({ channel: "1001", title: "一", updated: 1 });
  const [m] = t.store.chats();
  if (m) m.title = "脏";
  const one = t.store.chat("1001");
  if (one) one.title = "脏";
  assert.equal(t.store.chats()[0]?.title, "一");
  assert.equal(t.store.chat("1001")?.title, "一");
});
