import assert from "node:assert/strict";
import { test } from "node:test";
import { FILE_UPLOAD_TTL_MS, FILES_TOTAL_MAX_BYTES, STORAGE_DEFAULTS, type Envelope } from "@hx-aioa/protocol";
import type { Env } from "../src/env";
import { fileData } from "../src/files/data";
import type { Drive } from "../src/files/drive";
import { FileStore } from "../src/files/store";
import { checkTicket, ticketPath } from "../src/files/ticket";
import { memSql } from "./sql";

// Workers 才有 timingSafeEqual, 测试里补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

// #1893: 客户端上传登记不写库 (元数据签进上传票据), 传完一条 INSERT 建好传完的行; 分片登记带票据一条 INSERT, 提交一条 UPDATE
const ORIGIN = "https://x.test";
const META = { grp: "g1", name: "图 1.png", mime: "image/png", by: "user:u_a" };

function lab(drive?: Partial<Drive>) {
  const sql = memSql();
  const files = new FileStore(sql, { put: async () => ({}), delete: async () => undefined, get: async () => null } as unknown as R2Bucket, drive as Drive | undefined);
  const writes: string[] = [];
  const raw = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    if (/^\s*(insert|update|delete)/i.test(q)) writes.push(q.split(" ").slice(0, 3).join(" "));
    return raw(q, ...b);
  }) as SqlStorage["exec"];
  return { files, writes, sql };
}

const ev = (file: { id: string; name: string; size: number; mime: string }): Envelope =>
  ({ id: "e1", seq: 0, ts: 1, kind: "event", source: { id: "s", name: "s", type: "system" }, priority: "normal", data: { title: "t", file } }) as Envelope;

test("#1893 上传登记不写库, 传完一条 INSERT 建好传完的行, 发消息照旧 refs + 1", () => {
  const t = lab();
  const id = t.files.reserve(4, "r2");
  assert.deepEqual(t.writes, [], "登记 0 写");
  assert.equal(t.files.row(id), null);
  assert.ok(t.files.done(id, 4, undefined, { ...META, store: "r2" }));
  assert.deepEqual(t.writes, ["INSERT INTO file"], "建行与传完合成一条");
  const r = t.files.row(id)!;
  assert.deepEqual([r.grp, r.name, r.mime, r.by, r.size, r.done, r.refs, r.store], ["g1", "图 1.png", "image/png", "user:u_a", 4, 1, 0, "r2"]);
  assert.deepEqual(t.files.ref(id), { id, name: "图 1.png", size: 4, mime: "image/png" });
});

test("#1893 没被发出去的上传照旧 refs 0, 每天 sweep 清掉", async () => {
  const t = lab();
  const id = t.files.reserve(4, "r2");
  t.files.done(id, 4, undefined, { ...META, store: "r2" });
  assert.equal(await t.files.sweep(Date.now() + 2 * 86_400_000), 1);
  assert.equal(t.files.row(id), null);
});

test("#1893 登记占着 R2 额度直到传完或票据过期, 不会超卖", () => {
  const t = lab();
  const now = Date.now();
  const id = t.files.reserve(FILES_TOTAL_MAX_BYTES - 10, "r2", now);
  assert.deepEqual(t.files.pick(100, STORAGE_DEFAULTS), [507, "R2 文件总量已满, 先清理旧文件, 或在存储设置里改走 Drive"]);
  t.files.done(id, FILES_TOTAL_MAX_BYTES - 10, undefined, { ...META, store: "r2" });
  assert.equal(t.files.pick(5, STORAGE_DEFAULTS), "r2", "传完后只按库里的行算, 登记的额度放掉, 不重复计");
  assert.ok(Array.isArray(t.files.pick(100, STORAGE_DEFAULTS)));
  const t2 = lab();
  t2.files.reserve(FILES_TOTAL_MAX_BYTES - 10, "r2", now - FILE_UPLOAD_TTL_MS - 1);
  assert.equal(t2.files.pick(100, STORAGE_DEFAULTS), "r2", "票据过期的登记不再占额度");
});

test("#1893 票据带登记元数据: Worker 传完原样交给 Hub; 改了元数据票据无效; 旧票据没有元数据照旧", async () => {
  const done: unknown[][] = [];
  const hub = { fileDone: async (...a: unknown[]) => (done.push(a), true) };
  const bucket = { put: async () => ({ size: 4 }), delete: async () => undefined };
  const env = { TOKEN_SECRET: "k", AUTH_TOKEN: "k", FILES: bucket, HUB: { idFromName: () => "x", get: () => hub } } as unknown as Env;
  const put = async (path: string) => {
    const url = new URL(path, ORIGIN);
    return (await fileData(new Request(url, { method: "PUT", body: new Uint8Array([1, 2, 3, 4]), headers: { "content-length": "4" } }), env, url)) as Response;
  };
  const path = await ticketPath(env, "up", "f_1", Date.now() + 60_000, 4, "r2", META);
  assert.deepEqual((await checkTicket(env, "up", "f_1", new URL(path, ORIGIN)))?.meta, META);
  assert.equal((await put(path)).status, 200);
  assert.deepEqual(done[0], ["f_1", 4, undefined, { ...META, store: "r2" }]);
  const forged = new URL(path, ORIGIN);
  forged.searchParams.set("m", forged.searchParams.get("m")!.replace(/.$/, "A"));
  assert.equal((await put(forged.pathname + forged.search)).status, 403);
  assert.equal((await put(await ticketPath(env, "up", "f_2", Date.now() + 60_000, 4))).status, 200);
  assert.deepEqual(done[1], ["f_2", 4]);
});

test("#1893 分片上传: 登记带 Drive 票据一条 INSERT, 提交一条 UPDATE (传完并清票据)", async () => {
  const drive = {
    dir: async () => "/2026-12",
    init: async () => ({ ticket: "tk", chunkSize: 10, chunkCount: 2 }),
    commit: async () => ({ id: "n_1", size: 20 }),
    remove: async () => undefined,
  } as unknown as Partial<Drive>;
  const t = lab(drive);
  const c = await t.files.createChunked("g1", "big.bin", 20, "a/b", "user:u_a");
  assert.deepEqual(t.writes, ["INSERT INTO file"]);
  assert.equal(t.files.row(c.file.id)?.up, "tk");
  assert.deepEqual(await t.files.commit(c.file.id, ["r1", "r2"]), { id: c.file.id, name: "big.bin", size: 20, mime: "a/b" });
  assert.deepEqual(t.writes, ["INSERT INTO file", "UPDATE file SET"]);
  const r = t.files.row(c.file.id)!;
  assert.deepEqual([r.done, r.size, r.ext, r.up, r.store], [1, 20, "n_1", null, "cfd"]);
  await t.files.track(null, ev(c.file));
  assert.equal(t.files.row(c.file.id)?.refs, 1);
});
