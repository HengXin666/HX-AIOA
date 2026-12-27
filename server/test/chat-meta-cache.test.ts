import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatStore } from "../src/chat-store";
import { memSql } from "./sql";

// 数装整份群资料的次数 (#1000, 含 MAX(rev)): 整表读 C 行, 或 #1995 起读整份快照 1 行, 都算一次
function counted(sql: SqlStorage = memSql()) {
  let scans = 0;
  const wrapped = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^SELECT .* FROM chat_meta$/.test(q.trim())) scans++;
      if (!/^SELECT body FROM cold_snap WHERE k = \?$/.test(q.trim())) return sql.exec(q, ...b);
      const rows = sql.exec(q, ...b).toArray(); // 快照命中才算一次 (没有快照接着整表读, 那次算)
      if (rows.length) scans++;
      return { toArray: () => rows } as unknown as SqlStorageCursor<Record<string, SqlStorageValue>>;
    },
  } as unknown as SqlStorage;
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

test("群资料 (#1000 片3): 唤醒后先要版本 (GET /chats 的 ETag) 再拉全表, 只全表读一次; 写入与删行后版本只前进", () => {
  const before = counted();
  before.store.replaceChat({ channel: "1001", updated: 1 });
  before.store.replaceChat({ channel: "1002", updated: 1 });
  const t = counted(before.sql);
  const r0 = t.store.rev();
  assert.equal(r0, new ChatStore(before.sql).rev());
  assert.deepEqual(t.store.chats().map((m) => m.channel), ["1001", "1002"]);
  assert.equal(t.scans(), 1);
  t.store.patchChat("1001", { title: "改" }, 2);
  const r1 = t.store.rev();
  assert.ok(r1 > r0);
  t.store.dropChat("1001");
  assert.ok(t.store.rev() > r1);
  assert.equal(t.scans(), 1);
});

test("群资料 (#1449): 整表副本没装时 chat() 按群单查, 每群一次; 单查过 3 个群或要全表时整表读一次, 结果与整表读一致", () => {
  const before = counted();
  for (const c of ["1001", "1002", "1003", "1004"]) before.store.replaceChat({ channel: c, title: c, updated: 1 });
  let one = 0;
  const wrapped = { exec: (q: string, ...b: unknown[]) => (/FROM chat_meta WHERE channel = \?$/.test(q.trim()) && /^SELECT body /.test(q.trim()) && one++, before.sql.exec(q, ...b)) } as unknown as SqlStorage;
  const t = counted(wrapped);
  assert.equal(t.store.chat("1001")?.title, "1001");
  assert.equal(t.store.chat("1001")?.title, "1001");
  assert.equal(t.store.chat("9999"), null);
  assert.equal(t.store.chat("9999"), null);
  assert.deepEqual([one, t.scans()], [2, 0]);
  assert.equal(t.store.chat("1002")?.title, "1002");
  assert.equal(t.store.chat("1003")?.title, "1003");
  assert.deepEqual([one, t.scans()], [3, 1]);
  assert.deepEqual(t.store.chats(), new ChatStore(before.sql).chats());
  assert.equal(t.scans(), 1);

  const w = counted(before.sql);
  assert.equal(w.store.chat("1001")?.title, "1001");
  w.store.patchChat("1001", { title: "改" }, 2);
  assert.equal(w.store.chat("1001")?.title, "改");
  assert.equal(new ChatStore(before.sql).chat("1001")?.title, "改");
  assert.equal(w.scans(), 1);
});
