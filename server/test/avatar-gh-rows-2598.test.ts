import assert from "node:assert/strict";
import { test } from "node:test";
import type { AvatarRef } from "@hx-aioa/protocol";
import { grantLook, lookShown, sendersShown } from "../src/avatar/points";
import { AvatarStore, avatarSchema } from "../src/avatar/store";
import type { Core } from "../src/core";
import { ActivityStore, activitySchema } from "../src/github/activity";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #2598: 头像表按 holder 主键点读 (push 冷唤醒不再整表读 avatar_ref); 热力图水位查询走 rowid 范围, 不沿 ts 索引扫全表
const N = 162;
const AV = /avatar_ref/;
const seed = (i: number): AvatarRef => ({ seed: `s${i}`, span: 1 }) as AvatarRef;

function table() {
  const base = memSql();
  avatarSchema(base);
  for (let i = 0; i < N; i++) base.exec("INSERT INTO avatar_ref (holder, ref, by, at) VALUES (?, ?, ?, ?)", `grant:g${i}`, JSON.stringify(seed(i)), "u", i);
  const m = meteredSql(base);
  return { m, s: new AvatarStore(m.sql) };
}

test("冷唤醒点读: 一个对象读 1 行, 再读走内存, 没有的记下不再查", () => {
  const { m, s } = table();
  assert.deepEqual(s.get("grant:g7"), seed(7));
  assert.equal(m.rowsRead(AV), 1, "改前整表读 162 行");
  assert.deepEqual(s.row("grant:g7")?.ref, seed(7));
  assert.equal(s.get("acct:gw/none"), null);
  assert.equal(s.get("acct:gw/none"), null);
  assert.equal(m.statements(AV).length, 2, "同一对象只查一次, 没有也只查一次");
  assert.equal(m.rowsRead(AV), 1);
});

test("写: 同值不写, 新值写一行并进缓存, 删掉后读到没有且不再查", () => {
  const { m, s } = table();
  assert.equal(s.put("grant:g1", seed(1), "u"), false);
  assert.equal(m.rowsWritten(AV), 0);
  assert.equal(s.put("acct:gw/a1", seed(900), "u"), true);
  m.reset();
  assert.deepEqual(s.get("acct:gw/a1"), seed(900));
  assert.equal(s.del("acct:gw/a1"), true);
  assert.equal(s.get("acct:gw/a1"), null);
  assert.equal(s.del("acct:gw/a1"), false);
  assert.equal(m.rowsRead(AV), 0, "写过删过的都在内存");
  assert.equal(new AvatarStore(m.base).get("acct:gw/a1"), null, "库里也删了");
});

test("all 整读一次, 之后点读 0 行; replaceAll 照旧多删少补", () => {
  const { m, s } = table();
  s.get("grant:g3");
  assert.equal(s.all().size, N);
  m.reset();
  assert.deepEqual(s.get("grant:g100"), seed(100));
  assert.equal(s.get("acct:gw/none"), null);
  assert.equal(m.rowsRead(AV), 0);
  assert.equal(s.replaceAll({ "grant:g0": seed(0), "grant:new": seed(1) }, "m"), N - 1 + 1);
  assert.deepEqual([...new AvatarStore(m.base).all().keys()].sort(), ["grant:g0", "grant:new"]);
});

/** push 路径 (ctxSource → resolveFace → withShown → lookShown) 用到的那几块 Core。 */
function pushCore(s: AvatarStore) {
  return {
    avatars: s,
    config: { settings: async () => ({}) },
    chats: { chat: () => null },
    registry: { source: () => null },
  } as unknown as Core;
}

test("push 冷唤醒解析一个令牌头像: avatar_ref 读 ≤2 行 (令牌那行 + 跟的账号)", async () => {
  const { m, s } = table();
  const r = await lookShown(pushCore(s), grantLook({ id: "g5", faceSeed: "x", target: { gateway: "gw", agentId: "a", accountId: "a1" } }));
  assert.ok(r?.ref, "令牌有自己那行");
  assert.ok(m.rowsRead(AV) <= 2, `读了 ${m.rowsRead(AV)} 行`);
  assert.ok(m.statements(AV).every((x) => /WHERE holder = \?/.test(x.q)), "全是主键点读");
});

test("发送者列表 (多于 8 个) 先整读一次, 不退化成逐个点读", async () => {
  const { m, s } = table();
  const list = Array.from({ length: 20 }, (_, i) => ({ sid: `s${i}` }));
  await sendersShown(pushCore(s), list);
  assert.equal(m.statements(AV).length, 1);
  assert.equal(m.rowsRead(AV), N);
});

test("热力图水位 since: 查询计划走 rowid 范围, 不走 ts 索引 (线上原来每天扫 9.6k 行)", () => {
  const sql = memSql();
  activitySchema(sql);
  for (let i = 0; i < 2000; i++) sql.exec("INSERT INTO gh_activity (id, ts, body) VALUES (?, ?, ?)", `e${i}`, 1_000 + i, JSON.stringify({ kind: i % 3 ? "push" : "pr" }));
  const st = new ActivityStore(sql);
  const top = st.top();
  sql.exec("INSERT INTO gh_activity (id, ts, body) VALUES (?, ?, ?)", "new", 500, "{}");
  assert.equal(st.since(top), 500);
  assert.equal(st.since(top + 1), null);
  const m = meteredSql(sql);
  new ActivityStore(m.sql).since(top);
  const q = m.statements(/MIN\(ts\)/)[0]!.q;
  const plan = (sql.exec(`EXPLAIN QUERY PLAN ${q}`, top).toArray() as { detail: string }[]).map((r) => r.detail).join("; ");
  assert.match(plan, /INTEGER PRIMARY KEY \(rowid>\?\)/, plan);
  assert.doesNotMatch(plan, /gh_activity_ts/, plan);
});
