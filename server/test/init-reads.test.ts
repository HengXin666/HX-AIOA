import assert from "node:assert/strict";
import { after, test } from "node:test";
import { WakeLab, readers, type Wake } from "./wake-harness";

// #1401 Hub 唤醒的 init 读行, 在真 workerd 的 DO SQLite 上量 (rowsRead 与 CF 计费同口径):
// 已迁移库再唤醒只剩 schema_ver 一行, 账号表 U 行, 云 Agent 网关联表 G 行与两个 KV 键; 新库, 旧库升级仍完整做完

const K = 40;
const EV = 3_000;
// 邮件索引已在 D1 (#1408): ev 里照样有邮件群的信, Hub 没有 mail 表
const MAIL = 400;
// 账号表 K 行 + 网关 K 行 (+1 是联表多读的一行) + schema_ver 1 + KV 2
const CAP = 3 + K + (K + 1);
const LEFT = /^(SELECT v FROM schema_ver|SELECT id, name, body, pass FROM acct_user|SELECT s\.gateway, s\.message_id, g\.u FROM|kv\.get (prompt_overrides|todo_remind_planned))/;

const lab = new WakeLab();
after(() => lab.close());
const leftOnly = (w: Wake) => w.rows.filter((r) => r.r && !LEFT.test(r.stmt)).map((r) => `${r.r} ${r.stmt}`);

test("新库: 首唤醒建好全部表, 之后稳态只剩真用到的读, 没有写", async () => {
  const first = await lab.wake();
  assert.ok(first.written > 0);
  await lab.wake();
  const steady = await lab.wake();
  assert.deepEqual(leftOnly(steady), [], readers(steady).join("\n"));
  assert.ok(steady.read <= 5, `空库稳态 ${steady.read} 行`);
  assert.equal(steady.written, 0);
});

test(`已迁移库 (每表 ${K} 行, ev ${EV} 条): 第二次起每次唤醒 init 读行 <= ${CAP}, 写 0`, async () => {
  assert.deepEqual(await lab.seed(K, EV, MAIL), {});
  await lab.wake();
  for (let i = 0; i < 3; i++) {
    const w = await lab.wake();
    assert.ok(w.read <= CAP, `第 ${i + 2} 次 ${w.read} 行:\n${readers(w).join("\n")}`);
    assert.deepEqual(leftOnly(w), []);
    assert.equal(w.written, 0);
  }
});

test("旧库升级 (换部署, 缺 ev_kind_rare): 第一次唤醒建索引, 下一次起回到上限内; 唤醒不碰邮件表", async () => {
  // 旧库: 缓存那一行写于建 ev_kind_rare 的代码之前 (#1473 换部署不再整批重跑)
  await lab.raw(["DROP INDEX ev_kind_rare", "DELETE FROM schema_ver"]);
  lab.deploy("v2");
  const up = await lab.wake();
  assert.ok(up.rows.some((r) => /CREATE INDEX IF NOT EXISTS ev_kind_rare/.test(r.stmt) && r.r >= EV), "建索引读了 ev 全表");
  const [idx] = (await lab.raw(["SELECT name FROM sqlite_master WHERE name = 'ev_kind_rare'"])) as [unknown[]];
  assert.equal(idx.length, 1);
  await lab.wake();
  const w = await lab.wake();
  assert.ok(w.read <= CAP, readers(w).join("\n"));
  assert.ok(!w.rows.some((r) => /ev_kind_rare|\bmail(_facet|_conf|_fwd)?\b/.test(r.stmt) && r.r > 0), "不再重复建, 不读邮件表");
});

test("子号 Hub: 各有各的库与缓存, 首唤醒做完迁移, 之后同样只剩真用到的读", async () => {
  await lab.wake("sub-1");
  await lab.wake("sub-1");
  const w = await lab.wake("sub-1");
  assert.deepEqual(leftOnly(w), []);
  assert.ok(w.read <= 5);
});
