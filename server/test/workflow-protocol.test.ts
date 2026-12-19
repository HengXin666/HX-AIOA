import assert from "node:assert/strict";
import { test } from "node:test";
import { WF_DIFF_MAX, authorSessionOf, parseReview, parseWfHandoff, reviewComment, reviewRoute, wfReviewTitle, wfRunKey } from "@hx-aioa/protocol";

// 独立评审节点 (#769) 的协议纯函数: 交接物边界解析, 评审切段与结论, 去向, 评论正文, 作者会话
const SHA = "0123456789abcdef0123456789abcdef01234567";
const HANDOFF = {
  pr: { repo: "HengXin666/HX-AIOA", number: 770, sha: SHA, url: "https://github.com/HengXin666/HX-AIOA/pull/770", title: "feat(agent): 评审节点", body: "Closes #769\n作者会话: ctx_author", author: "hx" },
  diff: "diff --git a/x b/x\n+1",
  diffTruncated: false,
  files: ["server/src/x.ts"],
  issues: [{ number: 769, title: "独立评审节点", body: "需求原话", brief: "## 功能阐述\n..." }],
  shots: ["https://github.com/user-attachments/assets/a.png"],
  gates: { ui: false, billing: true, newFiles: ["server/src/workflow/points.ts"] },
  reviewer: "ctx_reviewer",
  alert: "100011",
  authorSession: "ctx_author",
};

test("parseWfHandoff: 合法的原样收下, 多余字段丢掉; 形状不对给中文原因", () => {
  const ok = parseWfHandoff({ ...HANDOFF, extra: 1 });
  assert.deepEqual(ok, HANDOFF);
  const { authorSession: _a, ...noAuthor } = HANDOFF;
  assert.deepEqual(parseWfHandoff(noAuthor), noAuthor, "作者会话可选");
  const bad = (v: unknown, re: RegExp) => assert.match(String(parseWfHandoff(v)), re);
  bad(null, /JSON 对象/);
  bad({ ...HANDOFF, pr: { ...HANDOFF.pr, repo: "x" } }, /owner\/name/);
  bad({ ...HANDOFF, pr: { ...HANDOFF.pr, sha: "ZZZ" } }, /提交号/);
  bad({ ...HANDOFF, diff: "x".repeat(WF_DIFF_MAX + 1) }, /最多/);
  bad({ ...HANDOFF, shots: ["http://a"] }, /https/);
  bad({ ...HANDOFF, gates: { ui: true } }, /gates/);
  bad({ ...HANDOFF, reviewer: "" }, /reviewer/);
  bad({ ...HANDOFF, issues: [{ number: 1 }] }, /issues/);
});

test("parseReview: 只认三个段名, 别的 ## 留在上一段; 结论取代码评审段末行", () => {
  const text = ["开场白不算", "## 交互评审", "看了截图", "结论: 通过", "## 闲话", "还在交互段里", "## 代码评审", "### 问题", "- 少了单测", "", "结论: 需改", ""].join("\n");
  const r = parseReview(text);
  assert.deepEqual(
    r.sections.map((s) => s.name),
    ["交互评审", "代码评审"],
  );
  assert.match(r.sections[0]!.body, /## 闲话\n还在交互段里$/);
  assert.equal(r.verdict, "需改");
  assert.equal(parseReview("## 代码评审\n好\n结论: 通过").verdict, "通过");
  assert.equal(parseReview("## 代码评审\n结论: 通过\n补一句").verdict, null, "结论不在末行不算");
  assert.equal(parseReview("没有分段").sections.length, 0);
  assert.equal(parseReview("## 代码评审\r\n结论：需改\r\n").verdict, "需改", "全角冒号与 CRLF 也认");
});

test("reviewRoute: 通过结束, 之前需改 < 2 回滚, 第 3 次与认不出结论告警", () => {
  assert.equal(reviewRoute(0, "通过"), "done");
  assert.equal(reviewRoute(5, "通过"), "done");
  assert.equal(reviewRoute(0, "需改"), "rollback");
  assert.equal(reviewRoute(1, "需改"), "rollback");
  assert.equal(reviewRoute(2, "需改"), "alert");
  assert.equal(reviewRoute(0, null), "alert");
  assert.equal(reviewRoute(2, "需改", 3), "rollback", "上限可改");
});

test("评论正文, 运行键, 标题, 作者会话", () => {
  assert.equal(reviewComment({ name: "代码评审", body: "好\n结论: 通过" }, "评审员", SHA), "## 代码评审\n独立评审节点 · 评审员 · 0123456\n\n好\n结论: 通过");
  assert.equal(wfRunKey("o/r", 3, "abc1234"), "o/r#3@abc1234");
  assert.equal(wfReviewTitle(770, SHA), "评审 PR #770 @0123456");
  assert.equal(authorSessionOf("Closes #1\n作者会话: ctx_9\n"), "ctx_9");
  assert.equal(authorSessionOf("作者会话：ctx_8"), "ctx_8");
  assert.equal(authorSessionOf("没写"), undefined);
});
