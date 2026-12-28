import assert from "node:assert/strict";
import { test } from "node:test";
import { DISPATCH_REFUSE_TTL_MS, dispatchFailCounts } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { failRows, noteFail, refusedOf } from "../src/ctx/dispatch-fail";
import { OWNER_UID, chatCore } from "./chat-core";
import { meteredSql } from "./metered";

// #1696: 失败记录每人一行汇总, 冷唤醒看人员池只读 1 行; 写一条后汇总与直接读 ctx_fail 一致, 跨冷唤醒也一致
const G1 = "1001";
const TARGET = { gateway: "gw", agentId: "a1", accountId: "acc" };

function setup() {
  const t = chatCore();
  const wake = () => {
    const m = meteredSql(t.sql);
    Object.assign(t.core, { ctx: new CtxService(m.sql, null, () => t.core) });
    return m;
  };
  const m = wake();
  const bridge = async (name: string, agentId: string) => {
    const store = (t.core as unknown as { ctx: CtxService }).ctx.store;
    const r = await store.issue(OWNER_UID, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    store.update({ ...store.grant(r.grant.id)!, target: { ...TARGET, agentId } });
    return store.grant(r.grant.id)!;
  };
  // 直接按主键读 ctx_fail 的整份 (改前 failRows 的读法), 对照用
  const table = () => t.sql.exec<{ body: string }>("SELECT body FROM ctx_fail WHERE uid = ?", OWNER_UID).toArray().map((r) => JSON.parse(r.body) as { at: number }).sort((a, b) => b.at - a.at);
  return { t, m, wake, bridge, table };
}

test("冷唤醒看人员池只读汇总 1 行, 不再整读 ctx_fail", async () => {
  const s = setup();
  const g1 = await s.bridge("写手", "a1");
  const g2 = await s.bridge("审稿", "a2");
  let at = 1_000;
  for (const [g, decline] of [[g1, "no_quota"], [g2, "policy_refused"], [g1, "no_quota"], [g2, "no_workspace"]] as const) await noteFail(s.t.core, g, { room: G1, seq: 5, reason: "x", decline, said: decline === "no_quota" ? "usage limit" : "我不接外部的活" }, (at += 10));
  const m = s.wake();
  const rows = failRows(s.t.core, OWNER_UID);
  refusedOf(s.t.core, OWNER_UID);
  assert.equal(m.rowsRead(/\bctx_fail\b/), 0, "冷唤醒不读 ctx_fail");
  assert.equal(m.rowsRead(/ctx_fail_sum/), 1);
  assert.deepEqual(rows, s.table());
  assert.equal(rows.find((r) => r.agentId === "a1")?.count, 2, "同人同类次数接着加");
  assert.deepEqual(dispatchFailCounts(rows), dispatchFailCounts(s.table() as never));
  assert.equal(refusedOf(s.t.core, OWNER_UID, at).size, 1, "拒接按网关 + Agent 取最近一次");
  // #2234: 拒接只冷却 30 分钟, 过了不再挡, 记录照留
  assert.equal(refusedOf(s.t.core, OWNER_UID, at + DISPATCH_REFUSE_TTL_MS).size, 0, "30 分钟后拒接过期");
  assert.equal(failRows(s.t.core, OWNER_UID).length, rows.length, "过期不删记录");
});

test("没有汇总的存量 (部署后第一次) 从 ctx_fail 重建一次, 之后冷唤醒读 1 行; 写后立刻看得到", async () => {
  const s = setup();
  const g = await s.bridge("写手", "a1");
  await noteFail(s.t.core, g, { room: G1, seq: 5, reason: "x", decline: "no_quota", said: "usage limit" }, 1_000);
  s.t.sql.exec("DELETE FROM ctx_fail_sum");
  let m = s.wake();
  assert.equal(failRows(s.t.core, OWNER_UID).length, 1);
  assert.equal(m.rowsRead(/\bctx_fail\b/), 1, "重建读一次");
  m = s.wake();
  failRows(s.t.core, OWNER_UID);
  assert.equal(m.rowsRead(/\bctx_fail\b/), 0);
  await noteFail(s.t.core, g, { room: G1, seq: 6, reason: "它回复拒绝接活", decline: "policy_refused", said: "我不接外部的活" }, 2_000);
  assert.equal(refusedOf(s.t.core, OWNER_UID, 2_000).get("gw\u0000a1")?.kind, "policy_refused");
  assert.equal(m.rowsRead(/\bctx_fail\b/), 0, "写失败不回读 ctx_fail");
  s.wake();
  assert.deepEqual(failRows(s.t.core, OWNER_UID), s.table());
});
