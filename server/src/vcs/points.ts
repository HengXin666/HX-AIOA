import type { CrSide } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";

// 代码托管写 PR 的切点 (契约登记在协议 AOP_POINTS): core 都不发, 代码托管授权插件 (如 hengxin666.gh) 一层以 uid 的授权发
export type VcsReviewComment = { track: string; path: string; line: number; side: CrSide; body: string };
export type VcsReviewThread = { id: string; root: number; url: string };
export type VcsWritePoints = {
  // edit 给了评论 id 就原地改那条; id 是评论 id (下次原地改用)
  "vcs.pr.comment": { in: { uid: string; repo: string; number: number; body: string; edit?: number }; out: { posted: boolean; url?: string; id?: number } };
  // 一次 review 发出全部新行评与线程回复 (COMMENT), 再 resolve / unresolve 线程; marker 在 body 里, 已有带它的 review 就不重发; threads 按跟踪号给新串
  "vcs.pr.review": {
    in: { uid: string; repo: string; number: number; commit: string; body: string; marker: string; comments: VcsReviewComment[]; replies: { thread: string; body: string }[]; resolve: string[]; unresolve: string[] };
    out: { posted: boolean; reviewId?: string; threads: Record<string, VcsReviewThread> };
  };
};
type In<P extends keyof VcsWritePoints> = VcsWritePoints[P]["in"];

/** 切点 vcs.pr.comment: core 不发。 */
export const prComment = (core: Core, x: In<"vcs.pr.comment">) => aop.run(core, "vcs.pr.comment", x, async () => ({ posted: false }));

/** 切点 vcs.pr.review: core 不发。 */
export const prReview = (core: Core, x: In<"vcs.pr.review">) => aop.run(core, "vcs.pr.review", x, async () => ({ posted: false, threads: {} }));
