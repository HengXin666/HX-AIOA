import assert from "node:assert/strict";
import { after, test } from "node:test";
import { BRIDGE_REASON, QUANT_NO_BASE, dispatchFailQuant, quantComparable, quantLine, receiptDayBody, receiptQuant, quantSum, type DispatchFails } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { DISPATCH_FAIL_ROUTES } from "../src/ctx/dispatch-fail";
import { BASE, chatCore } from "./chat-core";

// 可比数 (#1736, 口径重做 #2041): 单一操作的归一量, 分子分母同屏, 两期分母差不多才比; 派活没接成的近 3 天计数与调度统计同一份转发行
const DAY = 86_400_000;
const MIN = 60_000;

test("一句话 (#2041): 归一量分子分母同屏; 两期分母差不多才比, 差得多写不可比, 样本太少不下结论; 没有基准写哪天起有对照", () => {
  const rate = { key: "a", label: "完成率", kind: "rate" as const, better: "up" as const, numUnit: "次完成", denUnit: "次派活", denName: "派活量" };
  assert.deepEqual(quantLine({ ...rate, cur: { num: 956, den: 1158 }, base: { label: "上一个 3 天", frac: { num: 791, den: 1000 } } }), {
    key: "a",
    text: "完成率 82.6% (956 次完成 / 1,158 次派活), 上一个 3 天 79.1% (791 次完成 / 1,000 次派活), 高 3.5 个点, 变好",
    verdict: "good",
  });
  // 派活量 1,429 对 640: 总量与率都不比
  assert.deepEqual(quantLine({ ...rate, cur: { num: 1067, den: 1429 }, base: { label: "上一个 3 天", frac: { num: 400, den: 640 } } }), {
    key: "a",
    text: "完成率 74.7% (1,067 次完成 / 1,429 次派活), 上一个 3 天 62.5% (400 次完成 / 640 次派活), 派活量不同 (1,429 对 640 次派活), 不可比",
    verdict: "none",
  });
  assert.equal(quantLine({ ...rate, cur: { num: 9, den: 10 }, base: { label: "上一个 3 天", frac: { num: 5, den: 10 } } }).verdict, "none");
  assert.match(quantLine({ ...rate, cur: { num: 9, den: 10 }, base: { label: "上一个 3 天", frac: { num: 5, den: 10 } } }).text, /样本太少 \(分母不到 20\), 不下结论$/);
  assert.equal(quantComparable({ num: 0, den: 100 }, { label: "x", frac: { num: 0, den: 80 } }), "ok");
  assert.equal(quantComparable({ num: 0, den: 100 }, { label: "x", frac: { num: 0, den: 79 } }), "load");
  const per = { key: "w", label: "DO 行写入", kind: "per" as const, better: "down" as const, numUnit: "行", perUnit: "行/次请求", denUnit: "次 DO 请求", denName: "DO 请求量" };
  assert.equal(quantLine({ ...per, cur: { num: 10_861, den: 9_000 }, base: { label: "昨天同时段", frac: { num: 9_059, den: 9_100 } } }).text, "DO 行写入 1.2 行/次请求 (10,861 行 / 9,000 次 DO 请求), 昨天同时段 1 行/次请求 (9,059 行 / 9,100 次 DO 请求), 多 21.2%, 变差");
  assert.deepEqual(quantLine({ ...rate, cur: { num: 3, den: 30 } }, QUANT_NO_BASE), { key: "a", text: "完成率 10.0% (3 次完成 / 30 次派活), 上一期没有同口径记录 (每日汇总 2026-12-27 起记), 2027-01-02 起有对照", verdict: "none" });
  assert.equal(quantLine({ ...rate, cur: { num: 0, den: 0 } }).text, "完成率 不算 (0 次完成 / 0 次派活, 分母为 0)");
});

test("回执 (#2041): 覆盖率分子分母同屏只对目标线 100% 比; 省下等待按每回执回合摊, 回合数差不多才比上一个 3 天; 每日汇总按落定小时归", () => {
  const [cov] = receiptQuant({ receipts: 165, turns: 166, savedMs: 0 });
  assert.equal(cov!.text, "回执覆盖率 99.4% (165 个回执 / 166 个应回执回合), 应回执全收到 100.0%, 低 0.6 个点, 持平");
  const [c2, saved] = receiptQuant({ receipts: 90, turns: 100, savedMs: 900 * MIN }, { receipts: 99, turns: 100, savedMs: 495 * MIN });
  assert.equal(c2!.verdict, "bad");
  assert.equal(saved!.text, "每回执回合省下等待 10 分钟/回合 (900 分钟 / 90 个回执回合), 上一个 3 天 5 分钟/回合 (495 分钟 / 99 个回执回合), 多 100.0%, 变好");
  const [, few] = receiptQuant({ receipts: 90, turns: 100, savedMs: 900 * MIN }, { receipts: 30, turns: 40, savedMs: 300 * MIN });
  assert.equal(few!.verdict, "none");
  assert.match(few!.text, /回执回合数不同 \(90 对 30 个回执回合\), 不可比$/);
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
  assert.deepEqual(out.counts, { policy_refused: 0, no_workspace: 1, no_quota: 0, no_auth: 0, timeout: 1 });
  assert.equal(out.win!.total, 3);
  assert.equal(out.win!.other, 1);
  assert.equal(out.win!.sent, 4);
  assert.deepEqual(out.win!.prev, { total: 4, sent: 4 });
  // 分母 4 次派活, 样本太少: 只写率与分子分母, 不比上一期次数
  assert.equal(out.quant![0]!.text, "近 3 天没接成率 75.0% (3 次没接成 / 4 次派活), 上一个 3 天 100.0% (4 次没接成 / 4 次派活), 样本太少 (分母不到 20), 不下结论");
  assert.equal(dispatchFailQuant({ since: 0, windowMs: 0, total: 2, sent: 40, other: 0 })[0]!.text, `近 3 天没接成率 5.0% (2 次没接成 / 40 次派活), ${QUANT_NO_BASE}`);
  assert.equal(dispatchFailQuant({ since: 0, windowMs: 0, total: 30, sent: 300, other: 0, prev: { total: 40, sent: 100 } })[0]!.text, "近 3 天没接成率 10.0% (30 次没接成 / 300 次派活), 上一个 3 天 40.0% (40 次没接成 / 100 次派活), 派活量不同 (300 对 100 次派活), 不可比");
  assert.deepEqual(dispatchFailQuant({ since: 0, windowMs: 0, total: 0, sent: 0, other: 0 }), []);
});
