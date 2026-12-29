import { CR_THREAD_MARK_RE, type VcsPrThread } from "@hx-aioa/protocol";
import { POST } from "../constants";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { ApiFail } from "../http";
import type { VcsReviewThread, VcsWritePoints } from "../vcs/points";
import type { VcsReadPoints } from "../vcs/pr-read";
import { GH_CODE } from "./client";
import type { GhHub } from "./hub";
import { mine } from "./pr-read";
import type { GhService } from "./service";

// 切点 vcs.pr.review 上 GitHub 授权插件的一层 (#2273): GraphQL 建 pending review 一次放进全部行评与回复, 以 COMMENT 提交, 再 resolve / unresolve
type Obj = Record<string, unknown>;
type ReviewIn = VcsWritePoints["vcs.pr.review"]["in"];
const PENDING = "PENDING";
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
export const GH_DRAFT_BLOCK = "主人在这个 PR 上有一份没提交的 review 草稿, GitHub 只许一份, 评审发不出去; 提交或删掉草稿后下一次扫描会重发";

async function gql(svc: GhService, query: string, variables: Obj): Promise<Obj> {
  const b = obj((await svc.call("/graphql", { method: POST, body: { query, variables } })).body);
  const errs = arr(b.errors);
  if (errs.length) throw new ApiFail(502, GH_CODE, `GitHub GraphQL: ${str(errs[0]!.message)}`);
  return obj(b.data);
}

const STATE_Q = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){id reviews(last:50){nodes{id body state viewerDidAuthor}}}}}`;
const ADD_M = `mutation($pr:ID!,$commit:GitObjectID!,$body:String!,$threads:[DraftPullRequestReviewThread]){addPullRequestReview(input:{pullRequestId:$pr,commitOID:$commit,body:$body,threads:$threads}){pullRequestReview{id}}}`;
const DROP_M = `mutation($id:ID!){deletePullRequestReview(input:{pullRequestReviewId:$id}){clientMutationId}}`;
const THREADS_Q = `query($pr:ID!){node(id:$pr){... on PullRequest{reviewThreads(last:100){nodes{id comments(first:1){nodes{databaseId body url}}}}}}}`;

const READ_Q = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(last:100){nodes{id isResolved isOutdated path line originalLine root:comments(first:1){nodes{databaseId}} recent:comments(last:30){nodes{databaseId body createdAt author{login}}}}}}}}`;

/** PR 上的行评讨论串 (每串最近 30 条评论, 含第一条时也在里面)。 */
export async function readThreads(svc: GhService, x: VcsReadPoints["vcs.pr.threads.read"]["in"]): Promise<VcsPrThread[]> {
  const [owner, name] = x.repo.split("/");
  const d = await gql(svc, READ_Q, { owner, name, number: x.number });
  return arr(obj(obj(obj(d.repository).pullRequest).reviewThreads).nodes).map((t) => ({
    id: str(t.id),
    root: Number(arr(obj(t.root).nodes)[0]?.databaseId) || 0,
    path: str(t.path),
    line: Number(t.line ?? t.originalLine) || 0,
    outdated: t.isOutdated === true,
    resolved: t.isResolved === true,
    comments: arr(obj(t.recent).nodes).map((c) => ({ id: Number(c.databaseId) || 0, author: str(obj(c.author).login), body: str(c.body), at: Date.parse(str(c.createdAt)) || 0 })),
  }));
}

/** 回复与提交放在一份 mutation 里, 按书写顺序执行: 先进 pending review 的回复, 最后提交。 */
function submitDoc(n: number): string {
  const vars = Array.from({ length: n }, (_, i) => `,$t${i}:ID!,$b${i}:String!`).join("");
  const replies = Array.from({ length: n }, (_, i) => `r${i}:addPullRequestReviewThreadReply(input:{pullRequestReviewId:$id,pullRequestReviewThreadId:$t${i},body:$b${i}}){comment{id}}`).join(" ");
  return `mutation($id:ID!${vars}){${replies} s:submitPullRequestReview(input:{pullRequestReviewId:$id,event:COMMENT}){pullRequestReview{id}}}`;
}

function flipDoc(resolve: string[], unresolve: string[]): string {
  const all = [...resolve.map((t) => ["resolveReviewThread", t] as const), ...unresolve.map((t) => ["unresolveReviewThread", t] as const)];
  const vars = all.map((_, i) => `$x${i}:ID!`).join(",");
  return `mutation(${vars}){${all.map(([m], i) => `f${i}:${m}(input:{threadId:$x${i}}){thread{id}}`).join(" ")}}`;
}

/** 我们的串: 第一条评论带 cr:<跟踪号> 标记。 */
async function ourThreads(svc: GhService, pr: string): Promise<Record<string, VcsReviewThread>> {
  const d = await gql(svc, THREADS_Q, { pr });
  const out: Record<string, VcsReviewThread> = {};
  for (const t of arr(obj(obj(d.node).reviewThreads).nodes)) {
    const c = arr(obj(t.comments).nodes)[0];
    const m = c ? CR_THREAD_MARK_RE.exec(str(c.body)) : null;
    if (m) out[m[1]!] = { id: str(t.id), root: Number(c!.databaseId) || 0, url: str(c!.url) };
  }
  return out;
}

/** 发一次 review; 带同一 marker 的已提交 review 在就只补回线程映射, 我们留下的 pending 草稿删掉重来。 */
export async function postReview(svc: GhService, x: ReviewIn): Promise<VcsWritePoints["vcs.pr.review"]["out"]> {
  const [owner, name] = x.repo.split("/");
  const pr = obj(obj(obj(await gql(svc, STATE_Q, { owner, name, number: x.number })).repository).pullRequest);
  const prId = str(pr.id);
  const mineReviews = arr(obj(pr.reviews).nodes).filter((r) => r.viewerDidAuthor === true);
  const done = mineReviews.find((r) => r.state !== PENDING && str(r.body).includes(x.marker));
  let posted = false;
  let reviewId = done ? str(done.id) : "";
  if (!done) {
    const draft = mineReviews.find((r) => r.state === PENDING);
    if (draft && !str(draft.body).includes(x.marker)) throw new ApiFail(409, GH_CODE, GH_DRAFT_BLOCK);
    if (draft) await gql(svc, DROP_M, { id: str(draft.id) });
    const threads = x.comments.map((c) => ({ path: c.path, line: c.line, side: c.side, body: c.body }));
    // marker 必须进 review 正文: 重跑靠它认出已提交的 review 与我们自己留下的 pending 草稿
    const body = x.body.includes(x.marker) ? x.body : [x.body, x.marker].filter(Boolean).join("\n\n");
    const add = await gql(svc, ADD_M, { pr: prId, commit: x.commit, body, threads });
    reviewId = str(obj(obj(add.addPullRequestReview).pullRequestReview).id);
    const vars: Obj = { id: reviewId };
    x.replies.forEach((r, i) => ((vars[`t${i}`] = r.thread), (vars[`b${i}`] = r.body)));
    await gql(svc, submitDoc(x.replies.length), vars);
    posted = true;
  }
  if (x.resolve.length + x.unresolve.length) {
    const vars: Obj = {};
    [...x.resolve, ...x.unresolve].forEach((t, i) => (vars[`x${i}`] = t));
    await gql(svc, flipDoc(x.resolve, x.unresolve), vars);
  }
  return { posted, reviewId, threads: await ourThreads(svc, prId) };
}

export const GH_PR_REVIEW_ASPECTS: GrantAdvices<GhHub> = {
  "vcs.pr.review": async (hub, jp, next, ctx) => {
    const svc = await mine(hub, ctx.core() as Core, jp.input.uid, jp.input.repo);
    return svc ? postReview(svc, jp.input) : next();
  },
  "vcs.pr.threads.read": async (hub, jp, next, ctx) => {
    const svc = await mine(hub, ctx.core() as Core, jp.input.uid, jp.input.repo);
    return svc ? { threads: await readThreads(svc, jp.input) } : next();
  },
};
