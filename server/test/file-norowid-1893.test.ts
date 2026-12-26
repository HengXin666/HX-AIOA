import assert from "node:assert/strict";
import { test } from "node:test";
import { type Envelope, STORAGE_DEFAULTS } from "@hx-aioa/protocol";
import { FILE_REBUILT_KEY, FileStore, rebuildFileTable } from "../src/files/store";
import { runMigrations, type Migration } from "../src/migrations";
import { memSql } from "./sql";

// #1893: file 表改 WITHOUT ROWID, 去掉 file_grp, file_orphan 换成只收 refs <= 0 的部分索引; 一个附件登记只写 1 行, 引用与完成语义不变
const S = STORAGE_DEFAULTS;
const DAY = 86_400_000;
const OLD_DDL = [
  "CREATE TABLE file (id TEXT PRIMARY KEY, grp TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, mime TEXT NOT NULL, by TEXT NOT NULL, created INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, refs INTEGER NOT NULL DEFAULT 0, store TEXT NOT NULL DEFAULT 'r2', ext TEXT, up TEXT, last_dl INTEGER)",
  "CREATE INDEX file_grp ON file (grp)",
  "CREATE INDEX file_orphan ON file (refs, created)",
];

const bucket = () => ({ put: async (_id: string, b: string) => ({ size: b.length }), delete: async () => undefined, get: async () => null }) as unknown as R2Bucket;
const evOf = (file: { id: string; name: string; size: number; mime: string }, id = "e1"): Envelope =>
  ({ id, seq: 0, ts: 1, kind: "event", source: { id: "s", name: "s", type: "system" }, priority: "normal", data: { title: "t", file } }) as Envelope;
const shape = (sql: SqlStorage) => ({
  table: sql.exec<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'file'").one().sql,
  indexes: sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'file' ORDER BY name").toArray().map((r) => r.name),
});
const plan = (sql: SqlStorage, q: string, ...b: unknown[]) => sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail).join(" | ");

test("#1893 新库: WITHOUT ROWID, 没有主键自动索引, 只剩 file_loose 与 file_cold", () => {
  const sql = memSql();
  new FileStore(sql, bucket(), undefined);
  const s = shape(sql);
  assert.match(s.table, /WITHOUT ROWID/);
  assert.deepEqual(s.indexes, ["file_cold", "file_loose"]);
});

test("#1893 引用与完成语义不变: 建行即带引用的不进无引用索引, 降到 0 进 sweep, 清空群照删", async () => {
  const sql = memSql();
  const files = new FileStore(sql, bucket(), undefined);
  const now = Date.now();
  const mail = await files.claiming(async () => {
    const f = (await files.save("mail", "原文.html", "x".repeat(10), "text/html", "mail", S))!;
    await files.track(null, evOf(f));
    return f;
  });
  const up = files.create("g", "a.png", 5, "image/png", "u");
  assert.ok(files.done(up.id, 5));
  assert.equal(files.ref(up.id)?.size, 5, "传完的文件能取到引用");
  const loose = () => sql.exec<{ id: string }>("SELECT id FROM file INDEXED BY file_loose WHERE refs <= 0").toArray().map((r) => r.id);
  assert.deepEqual(loose(), [up.id], "收信的正文建行就有引用, 不在无引用索引里");
  await files.track(null, evOf(up, "e2"));
  assert.deepEqual(loose(), []);
  const m = files.row(mail.id)!;
  assert.deepEqual([m.done, m.refs], [1, 1], "收信正文一条 INSERT 带上完成与引用");
  await files.track(evOf(up, "e2"), { ...evOf(up, "e2"), deleted: true } as Envelope);
  assert.equal(files.row(up.id), null, "引用降到 0 当场删");
  const lost = files.create("g", "b.bin", 1, "a/b", "u", "r2", now - 2 * DAY);
  assert.match(plan(sql, "SELECT * FROM file WHERE refs <= 0 AND created < ?", now), /file_loose/);
  assert.equal(await files.sweep(now), 1);
  assert.equal(files.row(lost.id), null);
  assert.equal(await files.dropGroup("mail"), 1, "清空群不靠 file_grp 也删得掉");
  assert.equal(files.row(mail.id), null);
});

test("#1893 旧 rowid 库: 启动迁移逐行搬进 WITHOUT ROWID, 数据, 索引与标记都对, 第二次不跑", async () => {
  const sql = memSql();
  for (const q of OLD_DDL) sql.exec(q);
  sql.exec("CREATE TABLE ev_meta (k TEXT PRIMARY KEY, v INTEGER)");
  const T = Date.UTC(2026, 11, 26);
  for (let i = 0; i < 50; i++) {
    sql.exec(
      "INSERT INTO file (id, grp, name, size, mime, by, created, done, refs, store, ext, up, last_dl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      `f${i}`, i % 2 ? "mail" : "g", `n${i}`, i, "a/b", "o", T - i, i % 3 ? 1 : 0, i % 4, i % 5 ? "r2" : "cfd", i % 5 ? null : `x${i}`, i === 7 ? "tk" : null, i % 6 ? null : T,
    );
  }
  const all = () => sql.exec("SELECT * FROM file ORDER BY id").toArray();
  const before = all();
  const files = new FileStore(sql, bucket(), undefined);
  const list: Migration[] = [{ keys: [FILE_REBUILT_KEY], run: () => (rebuildFileTable(sql), sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, 1)", FILE_REBUILT_KEY)) }];
  assert.equal(await runMigrations(sql, list), 1);
  assert.deepEqual(all(), before, "每一行每一列原样");
  const s = shape(sql);
  assert.match(s.table, /WITHOUT ROWID/);
  assert.deepEqual(s.indexes, ["file_cold", "file_loose"]);
  assert.equal(files.row("f7")?.up, "tk");
  assert.equal(await runMigrations(sql, list), 0, "打过标记不再重建");
});
