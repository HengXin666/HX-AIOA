// node --import tsx client/web/src/agentgui/issue.check.ts
export {};
let n = 0;
const fail = (what: string): never => {
  throw new Error(`失败: ${what}`);
};
const assert = {
  ok: (c: unknown, what = "ok") => void (n++, c || fail(what)),
  equal: (a: unknown, b: unknown) => void (n++, a === b || fail(`${String(a)} != ${String(b)}`)),
  deepEqual: (a: unknown, b: unknown) => void (n++, JSON.stringify(a) === JSON.stringify(b) || fail(`${JSON.stringify(a)} != ${JSON.stringify(b)}`)),
};
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
const { DEFAULT_QUERY, dropView, issueOf, issuePrompt, kindOf, labelStyle, linkIssue, matches, queryParams, sameQuery, savedViews, saveView, sessionsOf } = await import("./issue");

const row = { number: 7, title: "安卓头像上传", author: "hx", open: true, reason: "", labels: [{ name: "android", color: "3ddc84", desc: "" }], assignees: [], comments: 0, updated: 0, created: 0, url: "u" };
assert.equal(kindOf(row), "open");
assert.equal(kindOf({ open: false, reason: "not_planned" }), "dropped");
assert.equal(kindOf({ open: false, reason: "completed" }), "done");
assert.ok(matches(row, "#7") && matches(row, "android 头像") && !matches(row, "ios"));
assert.deepEqual(queryParams(DEFAULT_QUERY), { state: "open", sort: "updated" });
assert.deepEqual(queryParams({ ...DEFAULT_QUERY, involve: "assigned", labels: ["bug"], search: " x " }), { state: "open", sort: "updated", involve: "assigned", labels: ["bug"], search: "x" });
assert.deepEqual(labelStyle("zz"), {});
assert.ok(String(labelStyle("3ddc84").backgroundColor).includes("color-mix"));
assert.ok(sameQuery({ ...DEFAULT_QUERY, labels: ["a", "b"] }, { ...DEFAULT_QUERY, labels: ["b", "a"] }));
saveView("/p", "我的", { ...DEFAULT_QUERY, involve: "authored" });
saveView("/p", "我的", { ...DEFAULT_QUERY, involve: "mentioned" });
assert.equal(savedViews("/p").length, 1);
assert.equal(savedViews("/p")[0]!.query.involve, "mentioned");
assert.equal(savedViews("/q").length, 0);
assert.equal(dropView("/p", "我的").length, 0);
linkIssue("h", "s1", { repo: "o/r", number: 7, title: "t", url: "u" });
linkIssue("h", "s2", { repo: "o/r", number: 7, title: "t", url: "u" });
linkIssue("g", "s3", { repo: "o/r", number: 7, title: "t", url: "u" });
assert.deepEqual(sessionsOf("h", "o/r", 7), ["s1", "s2"]);
linkIssue("h", "s1", null);
assert.equal(issueOf("h", "s1"), undefined);
const TPL = "处理 issue #{{number}}: {{title}}\n{{url}}{{#if body}}\n\n{{body}}{{/if}}";
const p = issuePrompt(TPL, { ...row, body: "x".repeat(2000), milestone: "", thread: [] });
assert.equal(issuePrompt(TPL, { ...row, body: "  ", milestone: "", thread: [] }), "处理 issue #7: 安卓头像上传\nu");
assert.ok(p.startsWith("处理 issue #7: 安卓头像上传\nu\n\n") && p.endsWith("…"));
const { issueBlock, issueQuery, issueRefs, isIssueToken, rankIssues } = await import("./issue-mention");
assert.deepEqual(issueRefs("看 @#12 和 @#7, 还有 @#12 \n@#3x a@#9 @#0"), [12]);
assert.deepEqual(issueRefs("@#12 @#7\n@#3"), [12, 7, 3]);
assert.deepEqual(issueRefs(Array.from({ length: 8 }, (_, i) => `@#${i + 1}`).join(" ")), [1, 2, 3, 4, 5]);
assert.equal(issueQuery("#22"), "22");
assert.equal(issueQuery("src/a"), null);
assert.ok(isIssueToken("#12") && !isIssueToken("#a") && !isIssueToken("src/#1"));
const rows = [17, 7, 70, 8].map((number) => ({ ...row, number, title: `t${number}` }));
assert.deepEqual(rankIssues(rows, "7").map((i) => i.number), [7, 70, 17]);
assert.deepEqual(rankIssues(rows, "t8").map((i) => i.number), [8]);
assert.equal(rankIssues(rows, "", 3).length, 3);
const blk = issueBlock({ ...row, body: "正文", milestone: "", thread: [{ author: "a", body: "好", at: 0 }] });
assert.equal(blk.type, "resource");
assert.equal(blk.resource?.uri, "u");
assert.ok(String(blk.resource?.text).startsWith("# #7 安卓头像上传\nu\n状态: 打开 · 标签: android\n\n正文\n\n## 最近评论\n- a: 好"));
console.log(`issue.check 通过 ${n} 项`);
