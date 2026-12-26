import assert from "node:assert/strict";
import { after, test } from "node:test";
import { BRIDGE_REASON, QUANT_NO_BASE, dispatchFailQuant, quantLine, receiptDayBody, receiptQuant, quantSum, type DispatchFails } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { DISPATCH_FAIL_ROUTES } from "../src/ctx/dispatch-fail";
import { BASE, chatCore } from "./chat-core";

// 可比数 (#1736): 现值, 和谁比, 好坏方向, 一句结论; 派活没接成的近 3 天计数与调度统计同一份转发行
const DAY = 86_400_000;
const MIN = 60_000;

test("一句话: 比率按百分点, 计数按相对百分比, 小变化算持平, 没有基准写哪天起有对照", () => {
  assert.deepEqual(quantLine({ key: "a", label: "完成率", value: 0.826, unit: "pct", better: "up", base: { label: "上一个 3 天", value: 0.791 } }), { key: "a", text: "完成率 82.6%, 上一个 3 天 79.1%, 高 3.5 个点, 变好", verdict: "good" });
  assert.equal(quantLine({ key: "b", label: "行读取", value: 351_277, unit: "count", better: "down", suffix: " 行", base: { label: "昨天同时段", value: 364_669 } }).verdict, "flat");
  assert.equal(quantLine({ key: "c", label: "行写入", value: 10_861, unit: "count", better: "down", suffix: " 行", base: { label: "昨天同时段", value: 9_059 } }).text, "行写入 10,861 行, 昨天同时段 9,059 行, 多 19.9%, 变差");
  assert.deepEqual(quantLine({ key: "d", label: "没接成", value: 3, unit: "count", better: "down" }), { key: "d", text: "没接成 3, 上一期没有同口径记录 (每日汇总 2026-12-27 起记), 2027-01-02 起有对照", verdict: "none" });
});

test("回执: 没有上一期时和 '应回执全收到' 比; 有上一期比上一个 3 天; 每日汇总按落定小时归", () => {
  const [cov] = receiptQuant({ receipts: 165, turns: 166, savedMs: 0 });
  assert.equal(cov!.text, "回执覆盖率 99.4%, 应回执全收到 100.0%, 低 0.6 个点, 持平");
  const [c2, saved] = receiptQuant({ receipts: 90, turns: 100, savedMs: 10 * 3_600_000 }, { receipts: 99, turns: 100, savedMs: 5 * 3_600_000 });
  assert.equal(c2!.verdict, "bad");
  assert.equal(saved!.text, "省下等待 10 小时, 上一个 3 天 5 小时, 多 100.0%, 变好");
  const d0 = Date.UTC(2026, 11, 20);
  const body = receiptDayBody([{ room: "r", done: d0 + 5 * 3_600_000 + 1, got: true, savedMs: 2 * MIN }, { room: "r", done: d0 + 5 * 3_600_000 + 2, got: false, savedMs: 9 * MIN }], d0);
  assert.deepEqual(body, { r: { 5: [2, 1, 2] } });
  assert.deepEqual(quantSum([{ day: "2026-12-20", body }], d0, d0 + DAY, 3), [2, 1, 2]);
  assert.deepEqual(quantSum([{ day: "2026-12-20", body }], d0 + 6 * 3_600_000, d0 + DAY, 3), [0, 0, 0]);
});

test("派活没接成: 近 3 天四类与调度统计同口径 (超时含落定原因是超时的), 每人一行仍是累计, 一句结论比上一个 3 天", async () => {
  const t = chatCore([]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: () => [] } });
  t.chats.replaceChat({ channel: "g1", title: "群", updated: 1 });
  const real = Date.now;
  const now = Date.UTC(2027, 0, 10, 12); // 同口径起记日之后
  Date.now = () => now;
  after(() => void (Date.now = real));
  let seq = 0;
  const put = (state: "replied" | "failed", at: number, reason = "") => ctx.store.bridge({ gid: "a", seq: ++seq, room: "g1", gateway: "gw", mid: `m${seq}`, state, reason, at, done: at + MIN });
  put("failed", now - DAY, BRIDGE_REASON.stalled);
  put("failed", now - DAY, '它回复工作区没开 ("工作区没开, 接不了"), 接入时要开工作区授权, 请接入它的人检查后再用');
  put("failed", now - DAY, "网络断了");
  put("replied", now - DAY);
  for (let i = 0; i < 4; i++) put("failed", now - 4 * DAY - i * 60 * MIN, "网络断了");
  const r = DISPATCH_FAIL_ROUTES[0]!;
  const res = await r.handler({ core: t.core, who: { owner: true }, req: new Request(`${BASE}${r.path}`), url: new URL(`${BASE}${r.path}`), params: [] } as never);
  const out = JSON.parse(await res.text()) as DispatchFails;
  assert.deepEqual(out.counts, { policy_refused: 0, no_workspace: 1, no_quota: 0, timeout: 1 });
  assert.equal(out.win!.total, 3);
  assert.equal(out.win!.other, 1);
  assert.equal(out.win!.prev, 4);
  assert.equal(out.quant![0]!.text, "近 3 天没接成 3 次, 上一个 3 天 4 次, 少 25.0%, 变好");
  assert.deepEqual(dispatchFailQuant({ since: 0, windowMs: 0, total: 2, other: 0 })[0]!.verdict, "none");
  assert.equal(dispatchFailQuant({ since: 0, windowMs: 0, total: 2, other: 0 })[0]!.text, `近 3 天没接成 2 次, ${QUANT_NO_BASE}`);
});
