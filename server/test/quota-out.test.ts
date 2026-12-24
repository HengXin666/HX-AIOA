import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxGatewayAgent } from "@hx-aioa/protocol";
import { markQuotaOut, markRows, quotaOutUntil, readingOut } from "../src/ctx/quota-out";

// #1158 P3 额度用完的记号: 读数剩 0 取用完那几项最晚的 resetAt, 没给按 1 小时; 402 记号到点自己消失
const H = 3_600_000;
const row = (agentId: string, accountId: string): CtxGatewayAgent => ({ gateway: "gw", gatewayName: "VPS", agentId, name: agentId, accountId, busy: false });

test("读数: 用完那几项里最晚的恢复时刻; 没用完给 undefined; 用完没给时刻给 null", () => {
  const m = (used: number, resetAt?: number) => ({ id: "d", label: "d", used, limit: 100, unit: "count" as const, ...(resetAt ? { resetAt } : {}) });
  assert.equal(readingOut({ accountId: "a", meters: [m(100, 5000), m(100, 9000), m(10, 99999)] }), 9000);
  assert.equal(readingOut({ accountId: "a", meters: [m(100)] }), null);
  assert.equal(readingOut({ accountId: "a", meters: [m(50, 5000)] }), undefined);
  assert.equal(readingOut(undefined), undefined);
});

test("402 记号: 标进列表行, 到点消失; 读数剩 0 也标", () => {
  const now = 1_000_000;
  markQuotaOut("u", "gw", "b1", undefined, now);
  assert.equal(quotaOutUntil("u", "gw", "b1", now), now + H);
  assert.equal(quotaOutUntil("u2", "gw", "b1", now), undefined, "按颁发人分开");
  const rows = [row("b1", "a1"), row("b2", "a2"), row("b3", "a3")];
  const quotas = new Map([["a2", { accountId: "a2", meters: [{ id: "d", label: "d", used: 100, limit: 100, unit: "count" as const }] }]]);
  assert.deepEqual(markRows("u", rows, quotas, now), ["b1", "b2"]);
  const again = [{ ...row("b1", "a1"), group: "额度用完" }, { ...row("b2", "a2"), busy: true }];
  assert.deepEqual(markRows("u", again, quotas, now), [], "已在 额度用完 下的与忙的照标, 但不再触发移组");
  assert.deepEqual(again.map((r) => r.quotaOut), [true, true]);
  assert.deepEqual(rows.map((r) => [r.quotaOut, r.quotaResetAt]), [[true, now + H], [true, now + H], [undefined, undefined]]);
  assert.equal(quotaOutUntil("u", "gw", "b1", now + H), undefined, "到点消失");
});
