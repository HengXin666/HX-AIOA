import assert from "node:assert/strict";
import { test } from "node:test";
import { postReview, GH_DRAFT_BLOCK } from "../src/gh/pr-review";

// vcs.pr.review 的 GitHub 一层 (#2273 S5): 假 GraphQL 记下每次调用; 一个 pending review 放进全部行评, 回复与提交在一份 mutation 里, 再关串; 同一 marker 已提交不重发, 自己留下的草稿删掉重来, 主人的草稿不碰
type Review = { id: string; body: string; state: string; viewerDidAuthor: boolean };
const MARK = "<!-- cr:7:1 -->";

function fakeGh(reviews: Review[] = []) {
  const calls: { query: string; variables: Record<string, unknown> }[] = [];
  const threads: { id: string; comments: { nodes: { databaseId: number; body: string; url: string }[] } }[] = [{ id: "T_old", comments: { nodes: [{ databaseId: 1, body: "别人的评论", url: "u0" }] } }];
  const svc = {
    call: async (path: string, init: { body: { query: string; variables: Record<string, unknown> } }) => {
      assert.equal(path, "/graphql");
      const { query, variables } = init.body;
      calls.push({ query, variables });
      const data = (d: unknown) => ({ status: 200, body: { data: d } });
      if (query.includes("reviews(last")) return data({ repository: { pullRequest: { id: "PR_1", reviews: { nodes: reviews } } } });
      if (query.includes("deletePullRequestReview")) return (reviews.splice(reviews.findIndex((r) => r.id === variables.id), 1), data({}));
      if (query.includes("addPullRequestReview(")) {
        const ts = variables.threads as { body: string }[];
        ts.forEach((t, i) => threads.push({ id: `T_${i}`, comments: { nodes: [{ databaseId: 200 + i, body: t.body, url: `https://x/pull/7#discussion_r${200 + i}` }] } }));
        reviews.push({ id: "R_new", body: String(variables.body), state: "PENDING", viewerDidAuthor: true });
        return data({ addPullRequestReview: { pullRequestReview: { id: "R_new" } } });
      }
      if (query.includes("submitPullRequestReview")) return ((reviews.find((r) => r.id === variables.id)!.state = "COMMENTED"), data({ s: { pullRequestReview: { id: variables.id } } }));
      if (query.includes("reviewThreads")) return data({ node: { reviewThreads: { nodes: threads } } });
      if (query.includes("resolveReviewThread")) return data({});
      return { status: 200, body: { errors: [{ message: "unknown" }] } };
    },
  };
  return { svc: svc as never, calls, reviews };
}

const input = (over: Record<string, unknown> = {}) => ({ uid: "u", repo: "o/r", number: 7, commit: "h1", body: "总评", marker: MARK, comments: [{ track: "a3f9", path: "a.ts", line: 2, side: "RIGHT" as const, body: "问题\n<!-- cr:a3f9 -->" }], replies: [{ thread: "T_old", body: "看到改了" }], resolve: ["T_old"], unresolve: [], ...over });

test("一次发出: 建 pending review 带全部行评, 回复与提交同一份 mutation (回复在前), 再关串; 线程按标记映射回跟踪号", async () => {
  const gh = fakeGh();
  const out = await postReview(gh.svc, input());
  assert.equal(out.posted, true);
  assert.equal(out.reviewId, "R_new");
  assert.deepEqual(out.threads, { a3f9: { id: "T_0", root: 200, url: "https://x/pull/7#discussion_r200" } });
  const add = gh.calls.find((c) => c.query.includes("addPullRequestReview("))!;
  assert.doesNotMatch(add.query, /event:/, "先建成 pending");
  assert.equal(add.variables.body, `总评\n\n${MARK}`, "marker 进 review 正文, 重跑才认得出");
  assert.deepEqual(add.variables.threads, [{ path: "a.ts", line: 2, side: "RIGHT", body: "问题\n<!-- cr:a3f9 -->" }]);
  const sub = gh.calls.find((c) => c.query.includes("submitPullRequestReview"))!;
  assert.ok(sub.query.indexOf("addPullRequestReviewThreadReply") < sub.query.indexOf("submitPullRequestReview"), "回复在提交前");
  assert.match(sub.query, /event:COMMENT/);
  assert.deepEqual([sub.variables.t0, sub.variables.b0], ["T_old", "看到改了"]);
  assert.ok(gh.calls.some((c) => c.query.includes("resolveReviewThread") && c.variables.x0 === "T_old"));
  assert.equal(gh.calls.length, 5, "查状态, 建, 回复加提交, 关串, 读串");
});

test("重跑: 同一 marker 的 review 已提交就不再建, 只补关串与映射; 我们留下的 pending 草稿删掉重建; 主人自己的草稿不碰, 报中文原因", async () => {
  const done = fakeGh([{ id: "R_1", body: `x ${MARK}`, state: "COMMENTED", viewerDidAuthor: true }]);
  const again = await postReview(done.svc, input({ resolve: [] }));
  assert.deepEqual([again.posted, again.reviewId], [false, "R_1"]);
  assert.ok(!done.calls.some((c) => c.query.includes("addPullRequestReview(")));

  const half = fakeGh([{ id: "R_half", body: `x ${MARK}`, state: "PENDING", viewerDidAuthor: true }]);
  const redo = await postReview(half.svc, input());
  assert.equal(redo.posted, true);
  assert.ok(half.calls.some((c) => c.query.includes("deletePullRequestReview") && c.variables.id === "R_half"));

  const owner = fakeGh([{ id: "R_mine", body: "主人写了一半", state: "PENDING", viewerDidAuthor: true }]);
  await assert.rejects(postReview(owner.svc, input()), (e: Error) => e.message === GH_DRAFT_BLOCK);
  assert.ok(!owner.calls.some((c) => c.query.includes("deletePullRequestReview")));
});
