import assert from "node:assert/strict";
import { test } from "node:test";
import { crBudgetText, crDiffFiles, crRoundBudget, parseCrSubmission, renderNumberedDiff } from "@hx-aioa/protocol";

// submit 入参的形状 (#2273 S3), 每轮预算 (设计第 8.2 节), 托管方按文件给的补丁换成行号 diff
const finding = { anchor: { path: "a.ts", line: 2 }, severity: "should", title: "t", body: "b", evidence: "e" };

test("形状对: side 默认 RIGHT, round 收数字也收文字, 空数组可省", () => {
  const r = parseCrSubmission({ round: 1, findings: [finding], summary: " 好 " });
  assert.deepEqual(r, { ok: true, value: { round: "1", verdicts: [], findings: [{ ...finding, anchor: { path: "a.ts", side: "RIGHT", line: 2 } }], replies: [], summary: "好" } });
});

test("形状不对: 每处一句中文, 重锚与重开要锚点, 同一跟踪号只给一条结论, 超长与超量拒收", () => {
  const bad = parseCrSubmission({
    verdicts: [{ track: "a3f9", verdict: "reanchor", note: "挪了" }, { track: "a3f9", verdict: "still", note: "还在" }, { track: "XYZ", verdict: "maybe", note: "" }],
    findings: [{ ...finding, severity: "blocker", title: "长".repeat(61), anchor: { path: "a.ts", line: 0 } }],
    replies: "不是数组",
    summary: "",
  });
  assert.equal(bad.ok, false);
  const errors = bad.ok ? [] : bad.errors;
  for (const re of [/verdicts\[0\]\.anchor: 重锚要给锚点/, /同一跟踪号只能给一条结论: a3f9/, /verdicts\[2\]\.track/, /verdicts\[2\]\.verdict 只能是/, /findings\[0\]\.severity/, /findings\[0\]\.title 最多 60 字/, /findings\[0\]\.anchor\.line/, /replies 要是数组/, /submit\.summary/]) {
    assert.ok(errors.some((e) => re.test(e)), `${re} 不在 ${errors.join(" | ")}`);
  }
  assert.equal(parseCrSubmission([]).ok, false);
  assert.equal(parseCrSubmission({ findings: Array(21).fill(finding), summary: "s" }).ok, false);
});

test("每轮预算: 首轮全档 6 + 3, 第 2 轮 2 条必须改, 之后 1 条, 最后一轮标最终, 答复轮 0", () => {
  assert.deepEqual(crRoundBudget("full", 1, 4), { severities: ["must", "should", "nit"], major: 6, nit: 3, final: false });
  assert.deepEqual(crRoundBudget("follow", 2, 4), { severities: ["must"], major: 2, nit: 0, final: false });
  assert.deepEqual(crRoundBudget("follow", 3, 4), { severities: ["must"], major: 1, nit: 0, final: false });
  assert.deepEqual(crRoundBudget("follow", 4, 4), { severities: ["must"], major: 1, nit: 0, final: true });
  assert.equal(crRoundBudget("reply", 0, 4).major, 0);
  assert.match(crBudgetText(crRoundBudget("full", 1, 4)), /必须改, 建议改, 最多 6 条; 顺手 最多 3 条/);
});

test("按文件的补丁: 新增, 改名带补丁照常出行号; 没补丁且没增删当二进制, 有增删 (托管方嫌大) 只给摘要", () => {
  const files = crDiffFiles([
    { path: "n.ts", status: "added", patch: "@@ -0,0 +1,2 @@\n+a\n+b", added: 2, removed: 0 },
    { path: "m.ts", status: "renamed", prev: "o.ts", patch: "@@ -1 +1 @@\n-x\n+y", added: 1, removed: 1 },
    { path: "p.png", status: "modified", added: 0, removed: 0 },
    { path: "big.ts", status: "modified", added: 5000, removed: 2 },
  ]);
  assert.deepEqual(files.map((f) => [f.status, f.path, f.body.kind, f.added, f.removed]), [["added", "n.ts", "text", 2, 0], ["renamed", "m.ts", "text", 1, 1], ["modified", "p.png", "binary", 0, 0], ["modified", "big.ts", "text", 5000, 2]]);
  const d = renderNumberedDiff(files);
  assert.deepEqual(d.files.map((f) => f.shown), ["full", "full", "binary", "summarized"]);
  assert.match(d.text, /共 5002 行, 不展开/);
  assert.ok(d.anchors.some((a) => a.path === "m.ts" && a.side === "LEFT" && a.line === 1));
});
