import assert from "node:assert/strict";
import { test } from "node:test";
import { FILES_TOTAL_MAX_BYTES, STORAGE_DEFAULTS } from "@hx-aioa/protocol";
import { FileStore } from "../src/files/store";
import { meteredSql } from "./metered";

// #1454: R2 总字节每个实例只 SUM 一次, 之后增删改按已知大小当场加减; 同一实例里读到的总量必须与重新 SUM 一样新
const SUM = /SUM\(size\) AS b FROM file WHERE store = 'r2'/;
const S = STORAGE_DEFAULTS;

function lab() {
  const m = meteredSql();
  const bucket = {
    put: async (_id: string, body: string | Uint8Array) => ({ size: typeof body === "string" ? new TextEncoder().encode(body).length : body.byteLength }),
    delete: async () => undefined,
    get: async () => null,
  } as unknown as R2Bucket;
  const files = new FileStore(m.sql, bucket, undefined);
  const fresh = () => (m.base.exec("SELECT SUM(size) AS b FROM file WHERE store = 'r2'").one() as { b: number | null }).b ?? 0;
  const sums = () => m.statements(SUM).length;
  // 快满时的判定当场跟着总量变: 还能放下 room 字节就选 r2, 放不下就 507
  const fits = (room: number) => files.pick(room, S) === "r2";
  return { m, files, fresh, sums, fits };
}

test("同一实例: 建, 完成, 删, 覆盖同 id 之后, 快满判定与重新 SUM 的总量一致, SUM 只跑一次", async () => {
  const t = lab();
  const big = t.files.create("g", "big", FILES_TOTAL_MAX_BYTES - 1000, "x", "o");
  t.files.done(big.id, FILES_TOTAL_MAX_BYTES - 1000);
  assert.equal(t.fits(1000), true);
  assert.equal(t.fits(1001), false);
  assert.equal(t.sums(), 1);

  // 新建与完成 (大小改了) 后同一实例立刻看见
  const a = t.files.create("g", "a", 300, "x", "o");
  assert.equal(t.fits(700), true);
  assert.equal(t.fits(701), false);
  t.files.done(a.id, 500);
  assert.equal(t.fits(500), true);
  assert.equal(t.fits(501), false);

  // save: 建 + 完成, 大小以后端实际为准
  const s = await t.files.save("g", "s.html", "x".repeat(200), "text/html", "o", S);
  assert.ok(s);
  assert.equal(t.fits(300), true);
  assert.equal(t.fits(301), false);

  // 给定 id 覆盖旧行: 减旧加新
  await t.files.save("g", "fixed", "x".repeat(100), "x", "o", S, "f_fixed");
  await t.files.save("g", "fixed", "x".repeat(40), "x", "o", S, "f_fixed");
  assert.equal(t.fits(260), true);
  assert.equal(t.fits(261), false);

  // 删掉 (引用降到 0) 后空出来
  await t.files.remove(a.id);
  assert.equal(t.fits(760), true);
  assert.equal(t.fits(761), false);

  // 存到 Drive 的行不算进 R2
  t.files.create("g", "d", 5_000, "x", "o", "cfd");
  assert.equal(t.fits(760), true);
  assert.equal(t.fits(761), false);
  assert.equal(t.sums(), 1, "整个过程 SUM 只跑了一次");
  assert.equal(FILES_TOTAL_MAX_BYTES - t.fresh(), 760, "与重新 SUM 一致");
});

test("缓存没算时改行不多读; 别处回报完成读 1 行旧值; 清空后作废, 下次重新 SUM 且与库一致", () => {
  const t = lab();
  const big = t.files.create("g", "big", FILES_TOTAL_MAX_BYTES - 1000, "x", "o");
  t.files.done(big.id, FILES_TOTAL_MAX_BYTES - 1000);
  const a = t.files.create("g", "a", 300, "x", "o");
  t.files.done(a.id, 300);
  assert.equal(t.m.statements(/SELECT size, store FROM file/).length, 0, "缓存没算时不读旧行");
  assert.equal(t.fits(700), true);
  assert.equal(t.fits(701), false);
  // 别处 (上传完成回报) 调 done 不带大小: 读 1 行旧值
  t.files.done(a.id, 100);
  assert.equal(t.m.statements(/SELECT size, store FROM file/).length, 1);
  assert.equal(t.fits(900), true);
  assert.equal(t.fits(901), false);
  assert.equal(FILES_TOTAL_MAX_BYTES - t.fresh(), 900);
  // Hub wipe: 库清空后作废
  t.m.base.exec("DELETE FROM file");
  t.files.forget();
  assert.equal(t.fits(1000), true);
  assert.equal(t.sums(), 2);
  assert.equal(t.fresh(), 0);
});
