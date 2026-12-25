import assert from "node:assert/strict";
import { after, test } from "node:test";
import { WakeLab, readers, type Wake } from "./wake-harness";

// #1448 建表建索引的存在性缓存: 在真 workerd 上量 Hub 每次唤醒 init 里 CREATE ... IF NOT EXISTS / DROP ... IF EXISTS 进库几次。
// 改前稳态每次唤醒 141 次 (都是 0 行, 但线上 sent_at 那条有过真读写); 改后稳态 0 次, 首建, 换部署, 缺索引的旧库照常建。

const SENT = "p_hengxin666_cloud_agent_sent";
const INDEX = `${SENT}_at`;
const DDL = /^(CREATE|DROP)\b/i;
const execs = (w: Wake) => w.rows.filter((r) => DDL.test(r.stmt)).reduce((n, r) => n + r.n, 0);
const ddlRows = (w: Wake) => w.rows.filter((r) => DDL.test(r.stmt)).reduce((n, r) => n + r.r + r.w, 0);
// 唤醒 init 读行上限, 同 init-reads-live (#1421)
const CAP = 4;

const lab = new WakeLab();
after(() => lab.close());

const hasIndex = async (name: string) => ((await lab.raw([`SELECT name FROM sqlite_master WHERE type = 'index' AND name = '${name}'`]))[0] as unknown[]).length === 1;

test("新库: 首次唤醒把表与索引都建出来, 之后每次唤醒建删语句 0 次进库, 0 读 0 写", async () => {
  const first = await lab.wake();
  assert.ok(execs(first) > 100, `首次唤醒应照常建表: ${execs(first)}`);
  assert.ok(await hasIndex(INDEX));
  await lab.wake();
  const w = await lab.wake();
  console.log(`首次唤醒建删语句 ${execs(first)} 次; 稳态 ${execs(w)} 次, init 读 ${w.read} 写 ${w.written}`);
  assert.equal(execs(w), 0, readers(w).join("\n"));
  assert.equal(ddlRows(w), 0);
  assert.equal(w.written, 0);
  assert.ok(w.read <= CAP, readers(w).join("\n"));
});

test("旧库缺索引 (发送表 40 行): 换部署后首个唤醒补建, 再下一次回到 0", async () => {
  const now = Date.now();
  const rows = Array.from({ length: 40 }, (_, i) => `INSERT INTO ${SENT} (gateway, message_id, text, at) VALUES ('g${i}', 'm${i}', 't', ${now - 86_400_000})`);
  await lab.raw([...rows, `DROP INDEX ${INDEX}`]);
  assert.equal(await hasIndex(INDEX), false);
  lab.deploy("v2");
  const w = await lab.wake();
  const build = w.rows.find((r) => r.stmt.startsWith(`CREATE INDEX IF NOT EXISTS ${INDEX} `));
  console.log(`补建 ${INDEX}: 读 ${build?.r} 写 ${build?.w}; 换部署首个唤醒建删语句 ${execs(w)} 次`);
  assert.ok(build && build.w > 0, "缺的索引真建了");
  assert.ok(execs(w) > 100, "换部署后整批重跑一次");
  assert.ok(await hasIndex(INDEX));
  await lab.wake();
  const s = await lab.wake();
  assert.equal(execs(s), 0, readers(s).join("\n"));
  assert.equal(s.written, 0);
  assert.ok(s.read <= CAP, readers(s).join("\n"));
});

test("同一部署里不经缓存删掉的索引: 缓存不知道, 换部署后补回", async () => {
  await lab.raw([`DROP INDEX ${INDEX}`]);
  const same = await lab.wake();
  assert.equal(execs(same), 0);
  lab.deploy("v3");
  await lab.wake();
  assert.ok(await hasIndex(INDEX));
});
