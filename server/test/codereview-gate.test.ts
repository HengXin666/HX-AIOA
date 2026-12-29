import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { crDiffFiles, crFindWindow, crFp, crGlob, crRoundBudget, crTrack, crTrivial, crWindow, gateSubmission, renderNumberedDiff, sha256Hex, type CrFinding, type CrGateIn, type CrNewFinding, type CrSubmission } from "@hx-aioa/protocol";

// 闸门 (#2273 设计第 8.1 节): 每一条规则各一例, 尤其缺结论整份拒收与同一块不重报; 指纹窗口跳过平凡行
const KEY = { uid: "u1", repo: "o/r", number: 7 };
const PATCH_A = "@@ -1,6 +1,8 @@ export function retry() {\n   const token = this.token;\n+  const res = await send(token);\n+  if (res.status === 401) {\n+    return send(token);\n   }\n   return res;\n-  log(old);\n   }";
const PATCH_B = "@@ -10,3 +10,4 @@ function other() {\n   const a = 1;\n+  const b = a + 1;\n   return a;\n }";
const files = [
  { path: "src/a.ts", status: "modified" as const, patch: PATCH_A, added: 3, removed: 1 },
  { path: "src/b.ts", status: "modified" as const, patch: PATCH_B, added: 1, removed: 0 },
  { path: "pnpm-lock.yaml", status: "modified" as const, patch: "@@ -1 +1,2 @@\n a: 1\n+b: 2", added: 1, removed: 0 },
];
const index = renderNumberedDiff(crDiffFiles(files)).anchors;
const must = (over: Partial<CrNewFinding> = {}): CrNewFinding => ({ anchor: { path: "src/a.ts", side: "RIGHT", line: 2 }, severity: "must", title: "过期后仍用旧令牌", body: "refresh 只更新了 this.token, 重试仍带旧值, 第二次必然 401", evidence: "const res = await send(token);", ...over });
const sub = (over: Partial<CrSubmission> = {}): CrSubmission => ({ verdicts: [], findings: [], replies: [], summary: "总评", ...over });
const gateIn = (over: Partial<CrGateIn> = {}): CrGateIn => ({ key: KEY, seq: 1, submission: sub(), index, ledger: [], budget: crRoundBudget("full", 1, 4), ignore: ["*.yaml", "dist/**"], ...over });
const whys = (x: CrGateIn) => gateSubmission(x).rejected.map((r) => `${r.item}: ${r.why}`);

function finding(over: Partial<CrFinding> = {}): CrFinding {
  const out = gateSubmission(gateIn({ submission: sub({ findings: [must()] }) }));
  const op = out.ops[0]!;
  assert.equal(op.kind, "add");
  return { ...op.finding, ...over };
}

test("同步 sha256 与 node:crypto 一致; 指纹窗口跳过只有括号标点的行, 锚定行带标记, 重锚能找回", () => {
  for (const s of ["", "abc", "评审", "x".repeat(119)]) assert.equal(sha256Hex(s), createHash("sha256").update(s).digest("hex"));
  assert.ok(crTrivial("  });") && crTrivial("") && !crTrivial("return x;"));
  const lines = ["a();", "}", "});", "b();", "c();", "}", "d();", "e();", "f();"];
  assert.equal(crWindow(lines, 4), "a();\nb();\n> c();\nd();\ne();");
  const screen = Array(30).fill("}").concat(["only();"]);
  assert.equal(crWindow(screen, 30), "> only();", "满屏 } 也不会落在平凡行上");
  assert.equal(crFindWindow(["x", ...lines].join("\n"), crWindow(lines, 4)), 6);
  assert.equal(crFindWindow([...lines, ...lines].join("\n"), crWindow(lines, 4)), null, "不止一处");
  assert.equal(crFp("a", "RIGHT", "w").length, 24);
  assert.equal(crTrack("abcdef12", new Set(["abcd"])), "abcde");
  assert.ok(crGlob("dist/**").test("dist/a/b.js") && crGlob("*.yaml").test("pnpm-lock.yaml") && !crGlob("*.yaml").test("a/b.yaml"));
});

test("一份好结果: 新条目进台账 (跟踪号, 窗口, 第几轮); 第 1 条锚点规则: 不在行号表, 平凡行, 不审的路径都拒", () => {
  const ok = gateSubmission(gateIn({ submission: sub({ findings: [must()] }) }));
  assert.deepEqual(ok.rejected, []);
  const f = ok.ops[0]!.finding;
  assert.equal(f.status, "open");
  assert.equal(f.track, f.fp.slice(0, 4));
  assert.deepEqual([f.first, f.last, f.line, f.side], [1, 1, 2, "RIGHT"]);
  assert.match(f.window, /> const res = await send\(token\);/);
  assert.match(whys(gateIn({ submission: sub({ findings: [must({ anchor: { path: "src/a.ts", side: "RIGHT", line: 99 } })] }) })).join(), /不在本轮行号表/);
  assert.match(whys(gateIn({ submission: sub({ findings: [must({ anchor: { path: "src/a.ts", side: "RIGHT", line: 5 }, evidence: "}" })] }) })).join(), /括号或标点/);
  assert.match(whys(gateIn({ submission: sub({ findings: [must({ anchor: { path: "pnpm-lock.yaml", side: "RIGHT", line: 2 }, evidence: "b: 2" })] }) })).join(), /不审的路径/);
  const left = gateSubmission(gateIn({ submission: sub({ findings: [must({ anchor: { path: "src/a.ts", side: "LEFT", line: 4 }, evidence: "log(old);" })] }) }));
  assert.deepEqual(left.rejected, [], "删除行用旧行号");
});

test("第 2, 3 条: evidence 要逐字在锚点那块里; 没有触发条件的条目不收", () => {
  assert.match(whys(gateIn({ submission: sub({ findings: [must({ evidence: "const b = a + 1;" })] }) })).join(), /evidence/);
  assert.deepEqual(gateSubmission(gateIn({ submission: sub({ findings: [must({ evidence: "  const   res = await send(token);  " })] }) })).rejected, [], "空白折叠后比");
  assert.match(whys(gateIn({ submission: sub({ findings: [must({ title: "请作者确认重试逻辑" })] }) })).join(), /触发条件/);
  assert.match(whys(gateIn({ submission: sub({ findings: [must({ body: "建议补测试" })] }) })).join(), /触发条件/);
});

test("第 4 条: 待核对的跟踪号缺一条结论整份拒收, 理由列出缺的; 拒收时一条台账写法都不给", () => {
  const a = finding();
  const b = finding({ fp: "ffff0000ffff0000ffff0000", track: "ffff", line: 3, window: "w2" });
  const x = gateIn({ seq: 2, budget: crRoundBudget("follow", 2, 4), ledger: [a, b], submission: sub({ verdicts: [{ track: a.track, verdict: "still", note: "还在" }], findings: [] }) });
  const out = gateSubmission(x);
  assert.deepEqual(out.ops, []);
  assert.deepEqual(out.rejected, [{ item: "verdicts", why: `待核对的跟踪号都要有结论, 缺: ffff` }]);
});

test("第 5 条: 结论要有据 (已解决引用改后的行, 重锚过锚点规则, 重开只给已解决且最多一次), 跟踪号要存在, 结论种类按状态", () => {
  const a = finding();
  const base = { seq: 2, budget: crRoundBudget("follow", 2, 4) };
  const v = (verdict: CrSubmission["verdicts"][number], ledger = [a]) => gateIn({ ...base, ledger, submission: sub({ verdicts: [verdict] }) });
  assert.match(whys(v({ track: a.track, verdict: "resolved", note: "改了" })).join(), /引用改后的行/);
  const ok = gateSubmission(v({ track: a.track, verdict: "resolved", note: "改了", anchor: { path: "src/a.ts", side: "RIGHT", line: 3 } }));
  assert.equal(ok.ops[0]!.kind === "set" && ok.ops[0]!.from, "open");
  assert.equal(ok.ops[0]!.finding.status, "resolved");
  assert.match(ok.ops[0]!.finding.reason, /第 2 轮 · 改了/);
  assert.match(whys(v({ track: "beef", verdict: "still", note: "x" })).join(), /没有这个跟踪号/);
  assert.match(whys(v({ track: a.track, verdict: "reanchor", note: "x", anchor: { path: "src/a.ts", side: "RIGHT", line: 3 } })).join(), /只能给 still \/ resolved \/ wontfix/);
  const lost = { ...a, status: "lost" as const };
  assert.match(whys(v({ track: a.track, verdict: "reanchor", note: "x", anchor: { path: "src/a.ts", side: "RIGHT", line: 99 } }, [lost])).join(), /不在本轮行号表/);
  const moved = gateSubmission(v({ track: a.track, verdict: "reanchor", note: "移到这", anchor: { path: "src/b.ts", side: "RIGHT", line: 11 } }, [lost])).ops[0]!.finding;
  assert.deepEqual([moved.status, moved.path, moved.line, moved.fp], ["open", "src/b.ts", 11, a.fp], "线程与 fp 不换");
  const done = { ...a, status: "resolved" as const };
  const re = gateSubmission(v({ track: a.track, verdict: "reopen", note: "又坏了", anchor: { path: "src/a.ts", side: "RIGHT", line: 2 } }, [done])).ops[0]!.finding;
  assert.deepEqual([re.status, re.reopened], ["open", 1]);
  assert.match(whys(v({ track: a.track, verdict: "reopen", note: "又坏了", anchor: { path: "src/a.ts", side: "RIGHT", line: 2 } }, [{ ...done, reopened: 1 }])).join(), /重开过一次/);
  assert.match(whys(v({ track: a.track, verdict: "still", note: "x" }, [done])).join(), /不在待核对清单/);
});

test("第 6 条: 新条目落进已有跟踪号的块, 或指纹撞上已有条目, 或本份里重复, 都拒", () => {
  const a = finding();
  const verdicts = [{ track: a.track, verdict: "still" as const, note: "还在" }];
  const x = (findings: CrNewFinding[]) => gateIn({ ledger: [a], submission: sub({ verdicts, findings }) });
  assert.match(whys(x([must({ anchor: { path: "src/a.ts", side: "RIGHT", line: 3 }, evidence: "if (res.status === 401) {" })])).join(), new RegExp(`这一块已有跟踪号 ${a.track}`));
  assert.deepEqual(whys(x([must({ anchor: { path: "src/b.ts", side: "RIGHT", line: 11 }, evidence: "const b = a + 1;" })])), [], "别的块照收");
  const wontfix = { ...a, status: "wontfix" as const };
  assert.match(whys(gateIn({ ledger: [wontfix], submission: sub({ findings: [must({ anchor: { path: "src/a.ts", side: "RIGHT", line: 4 }, evidence: "return send(token);" })] }) })).join(), /这一块已有跟踪号/);
  const resolved = { ...a, status: "resolved" as const };
  assert.match(whys(gateIn({ ledger: [resolved], submission: sub({ findings: [must()] }) })).join(), /同一处/);
  assert.match(whys(gateIn({ submission: sub({ findings: [must(), must({ title: "另一种说法" })] }) })).join(), /本份里前面一条/);
});

test("第 7 条: 按轮收档位与预算, 超了拒收不替 Agent 挑; 跟进轮只收落在新增行上的必须改", () => {
  const six = [1, 2, 3, 4].map((l) => must({ anchor: { path: "src/a.ts", side: "RIGHT", line: l + 0 }, evidence: index.find((a) => a.path === "src/a.ts" && a.line === l && a.side === "RIGHT")!.text }));
  const out = gateSubmission(gateIn({ budget: { severities: ["must", "should", "nit"], major: 2, nit: 0, final: false }, submission: sub({ findings: six.slice(0, 1).concat(must({ anchor: { path: "src/b.ts", side: "RIGHT", line: 11 }, evidence: "const b = a + 1;" }), must({ anchor: { path: "src/b.ts", side: "RIGHT", line: 10 }, evidence: "const a = 1;" })) }) }));
  assert.deepEqual(out.ops, []);
  assert.match(out.rejected.map((r) => r.why).join(), /最多 2 条, 交了 3 条, 删掉 1 条/);
  const follow = crRoundBudget("follow", 2, 4);
  assert.match(whys(gateIn({ seq: 2, budget: follow, submission: sub({ findings: [must({ severity: "should" })] }) })).join(), /只收 必须改/);
  const scope = index.filter((a) => a.kind === "add").map((a) => `${a.side}:${a.line}:${a.path}`);
  assert.match(whys(gateIn({ seq: 2, budget: follow, scope, submission: sub({ findings: [must({ anchor: { path: "src/b.ts", side: "RIGHT", line: 10 }, evidence: "const a = 1;" })] }) })).join(), /本轮新增或修改的行/);
  assert.deepEqual(whys(gateIn({ seq: 2, budget: follow, scope, submission: sub({ findings: [must()] }) })), []);
  assert.match(whys(gateIn({ budget: crRoundBudget("reply", 1, 4), submission: sub({ findings: [must()] }) })).join(), /只收 无/);
});
