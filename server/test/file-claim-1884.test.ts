import assert from "node:assert/strict";
import { test } from "node:test";
import { type Envelope, STORAGE_DEFAULTS } from "@hx-aioa/protocol";
import { FileStore, claimFiles } from "../src/files/store";
import { memSql } from "./sql";

// #1884: 服务端存的文件先写字节再一条 INSERT 建好传完的行; 作用域里预记引用, 消息入库认领, 没认领的结束时退回
const S = STORAGE_DEFAULTS;

function lab() {
  const sql = memSql();
  const put: string[] = [];
  const bucket = {
    put: async (id: string, body: string) => (put.push(id), { size: body.length }),
    delete: async () => undefined,
    get: async () => null,
  } as unknown as R2Bucket;
  const files = new FileStore(sql, bucket, undefined);
  const writes: string[] = [];
  const raw = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    if (/^\s*(insert|update|delete)/i.test(q)) writes.push(q.split(" ").slice(0, 3).join(" "));
    return raw(q, ...b);
  }) as SqlStorage["exec"];
  const row = (id: string) => ({ ...sql.exec<{ done: number; refs: number; size: number }>("SELECT done, refs, size FROM file WHERE id = ?", id).toArray()[0] });
  return { files, writes, row, put };
}

const evOf = (file?: { id: string; name: string; size: number; mime: string }): Envelope =>
  ({ id: "e1", seq: 0, ts: 1, kind: "event", source: { id: "s", name: "s", type: "system" }, priority: "normal", data: { title: "t", ...(file ? { file } : {}) } }) as Envelope;

test("#1884 作用域里存的文件: 一条 INSERT 建好传完的行, 入库认领不再 refs + 1, 引用数同改前", async () => {
  const t = lab();
  const ref = await t.files.claiming(async () => {
    const f = (await t.files.save("g", "a.html", "x".repeat(10), "text/html", "o", S))!;
    await t.files.track(null, evOf(f));
    return f;
  });
  assert.deepEqual(t.writes, ["INSERT INTO file"], "建行, 传完, 引用合成一条写");
  assert.deepEqual(t.row(ref.id), { done: 1, refs: 1, size: 10 });
  assert.deepEqual(t.put, [ref.id], "字节先写, 地址就是行 id");
});

test("#1884 存了没入库 (失败或被丢弃): 作用域结束退回引用, 和改前一样 refs 0 留给每天的 sweep", async () => {
  const t = lab();
  let id = "";
  await assert.rejects(
    t.files.claiming(async () => {
      id = (await t.files.save("g", "a.txt", "x", "text/plain", "o", S))!.id;
      throw new Error("入库失败");
    }),
  );
  assert.deepEqual(t.row(id), { done: 1, refs: 0, size: 1 });
  assert.equal(await t.files.sweep(Date.now() + 2 * 86_400_000), 1, "过一天照旧清掉");
});

test("#1884 没有作用域, 或同一文件被两条消息引用: 照旧逐条 refs + 1; 嵌套作用域并进外层", async () => {
  const t = lab();
  const plain = (await t.files.save("g", "p.txt", "x", "text/plain", "o", S))!;
  assert.equal(t.row(plain.id)!.refs, 0);
  await t.files.track(null, evOf(plain));
  assert.equal(t.row(plain.id)!.refs, 1);

  const two = await claimFiles(t.files, () =>
    claimFiles(t.files, async () => {
      const f = (await t.files.save("g", "b.txt", "x", "text/plain", "o", S))!;
      await t.files.track(null, evOf(f));
      await t.files.track(null, { ...evOf(f), id: "e2" });
      return f;
    }),
  );
  assert.equal(t.row(two.id)!.refs, 2);

  // 同一个定死的 id 再存一次 (网关附件地址相同): 原地覆盖, 引用累加
  await t.files.claiming(async () => {
    const f = (await t.files.save("g", "b.txt", "xy", "text/plain", "o", S, two.id))!;
    await t.files.track(null, { ...evOf(f), id: "e3" });
  });
  assert.deepEqual(t.row(two.id), { done: 1, refs: 3, size: 2 });
  assert.equal(await claimFiles(undefined, async () => 7), 7, "没挂文件库照常跑");
});
