import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HANDOFF_SINCE, HANDOFF_SUGGEST_MIN_N, handoffMissMd, handoffQuant, handoffReportMd, handoffShadowCore, handoffSuggest, type HandoffDay, type HandoffTopicDay } from "@hx-aioa/protocol";
import { buildReport, quantOf, reportArgs, reportMd, writeReport } from "../scripts/handoff-report";

const topic = (i: number, switches: number): HandoffTopicDay => ({ room: "r", topic: `t:${i}`, n: switches + 1, switches, hops: [1, 2], cuts: 0, pingpong: switches > 2 ? 2 : 0, done: 1, fake: i % 4 === 0 ? 1 : 0, quiet: [60_000 * i], gaps: [] });
const daysOf = (n: number, per = 4): HandoffDay[] =>
  Array.from({ length: n }, (_, d) => ({ day: `2027-01-${String(d + 1).padStart(2, "0")}`, body: { topics: Array.from({ length: per }, (_, i) => topic(d * per + i, i)).map((t) => ({ ...t, hits: handoffShadowCore(t) })) } }));
const quant = (n: number, per?: number) => handoffQuant(daysOf(n, per), { since: 0, now: 1, missing: [] });

test("不满 14 天不给建议, 算出哪天满", () => {
  const s = handoffSuggest(quant(5));
  assert.equal(s.ready, false);
  assert.deepEqual([s.have, s.need, s.readyOn], [5, 14, "2027-01-14"]);
  const md = handoffReportMd(quant(5), s, "2027-01-05T00:00:00Z");
  assert.match(md, /还差 9 天才满 14 天, 按现在的进度约 2027-01-14 满/);
  assert.match(md, /不作数/);
  assert.equal(handoffSuggest(handoffQuant([], { since: 0, now: 1, missing: [] })).readyOn, "", "没数时不猜日期");
});

test("满 14 天按 P90 给建议, 报告含每个量的分位与样本数", () => {
  const q = quant(14);
  const s = handoffSuggest(q);
  assert.equal(s.ready, true);
  const sw = s.items.find((i) => i.rule === "switch")!;
  assert.deepEqual([sw.key, sw.pct, sw.value, sw.n], ["HANDOFF_SWITCH_MAX", "p90", q.shadow.find((x) => x.rule === "switch")!.dist.p90, 56]);
  assert.equal(sw.over, q.shadow.find((x) => x.rule === "switch")!.over.p90);
  assert.equal(sw.thin, 56 < HANDOFF_SUGGEST_MIN_N);
  assert.deepEqual(s.items.map((i) => i.key), ["HANDOFF_SWITCH_MAX", "PINGPONG_ROUNDS_MAX", "HOP_ESCALATE_AT", "IDLE_STALL_MS"]);
  const md = handoffReportMd(q, s, "2027-01-14T00:00:00Z");
  assert.doesNotMatch(md, /还差/);
  assert.match(md, /\| 转手次数 \| 56 \| /);
  assert.match(md, /`IDLE_STALL_MS` \| 空转时长 \| P90 \| [\d.]+ 分钟/);
  assert.match(md, /假完成代理 .* 14\/56 \(25%\)/);
  assert.match(md, /仍是影子模式/);
});

test("样本少标样本不足", () => {
  const s = handoffSuggest(quant(14, 1));
  assert.ok(s.items.every((i) => i.thin));
  assert.match(handoffReportMd(quant(14, 1), s, "x"), new RegExp(`样本不足 ${HANDOFF_SUGGEST_MIN_N}`));
});

test("脚本: 没配令牌写明缺什么, 配了读接口出 md 与 json", async () => {
  const none = await buildReport({ days: 14, out: "" }, {}, async () => assert.fail("没令牌不该请求"));
  assert.match(none.error!, /AIOA_CTX_TOKEN/);
  assert.match(reportMd(none), /没生成/);
  const seen: string[] = [];
  const q = quant(3);
  const r = await buildReport({ days: 7, out: "" }, { AIOA_CTX_SERVER: "https://x.test/", AIOA_CTX_TOKEN: "hxc_t" }, async (url, init) => {
    seen.push(`${url} ${init.headers.Authorization}`);
    return { ok: true, status: 200, text: async () => JSON.stringify(q) };
  }, new Date(0));
  assert.deepEqual(seen, ["https://x.test/api/v1/ctx/dispatch/handoff-quant?days=7&format=json Bearer hxc_t"]);
  assert.equal(r.suggest!.have, 3);
  const bad = await buildReport({ days: 7, out: "" }, { AIOA_CTX_SERVER: "https://x.test", AIOA_CTX_TOKEN: "t" }, async () => ({ ok: false, status: 403, text: async () => "forbidden" }));
  assert.match(bad.error!, /HTTP 403 forbidden/);
  const d = mkdtempSync(join(tmpdir(), "handoff-report-"));
  try {
    const files = writeReport(r, d);
    assert.match(readFileSync(files[0]!, "utf8"), /# 交接量化14天报告/);
    assert.equal(JSON.parse(readFileSync(files[1]!, "utf8")).quant.topics, q.topics);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("脚本参数", () => {
  assert.deepEqual(reportArgs(["--days", "7", "--out", "o"]), { days: 7, out: "o" });
  assert.throws(() => reportArgs(["--days", "31"]), /1 到 30/);
  assert.throws(() => reportArgs(["--x", "1"]), /不认识/);
});

test("接口回文本 (200 但不是交接量化 JSON) 时报错, 不当 0 出空表", async () => {
  const env = { AIOA_CTX_SERVER: "https://x.test", AIOA_CTX_TOKEN: "t" };
  for (const body of ["# 交接量化\n没有样本", "{}", '{"rooms":[]}']) {
    const r = await buildReport({ days: 14, out: "" }, env, async () => ({ ok: true, status: 200, text: async () => body }));
    assert.equal(r.quant, undefined, body);
    assert.match(r.error!, /不是交接量化 JSON/);
    assert.match(reportMd(r), /没生成: 读交接量化失败/);
  }
  assert.equal(quantOf("x"), null);
  assert.ok(quantOf(JSON.stringify(quant(1))));
});

test("无样本原因: 缺的天按原因分组并成段, 一天都没有时开头写明, 不只给空表", () => {
  const missing = ["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-31", "2027-01-01", "2027-01-02"];
  const why = { "2026-12-19": "before", "2026-12-20": "before", "2026-12-21": "before", "2026-12-31": "none", "2027-01-01": "none", "2027-01-02": "unread" } as const;
  const q = handoffQuant([], { since: 0, now: 1, missing, why });
  assert.deepEqual(q.why, why);
  const md = handoffReportMd(q, handoffSuggest(q), "x");
  assert.match(md, /## 无样本原因\n\n本期没有样本/);
  assert.match(md, /- 起记前: [^\n]*: 2026-12-19 到 2026-12-21 \(3 天\)\n/);
  assert.match(md, /- 这天没有交接: [^\n]*: 2026-12-31 到 2027-01-01 \(2 天\)\n/);
  assert.match(md, /- 读不到: [^\n]*: 2027-01-02\n/);
  assert.ok(md.indexOf("无样本原因") < md.indexOf("## 分布"), "原因在分布表前面");
  assert.match(handoffMissMd({ days: [], missing: ["2027-01-03"] }).join("\n"), /原因未知: 2027-01-03|原因未知[^\n]*: 2027-01-03/, "老服务端没给原因");
  assert.deepEqual(handoffMissMd({ days: ["2027-01-01"], missing: [] }), [], "不缺天不写这一节");
  const some = handoffMissMd({ days: ["2027-01-01"], missing: ["2027-01-02"], why: { "2027-01-02": "none" } });
  assert.doesNotMatch(some.join("\n"), /本期没有样本/);
  assert.ok(HANDOFF_SINCE > Date.UTC(2026, 11, 31) && HANDOFF_SINCE < Date.UTC(2027, 0, 1), "起记时刻是 #2429 部署那天");
});
