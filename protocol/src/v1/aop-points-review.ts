// 切点契约登记表的一段 (#2025): 评审件的登记, 完整性门禁与流转, core: 在待办插件 (server/src/plugins/todo-review.ts); 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, REACH_ROOM, type AopPointDef } from "./aop-def";

const ISSUE = "#2025";

export const AOP_POINTS_REVIEW = {
  // 登记 (#2025): 落库的一条人说的话, 判它是不是主人要评审的; main 是 core 判的 "主人本人说的"; core: 主人本人且含关键词表里的词, 等级按话里的 L 几, 负责人取 @ 的第一个 Agent; 插件可改词表, 改等级与负责人, 或短路不登记
  "review.register.match": {
    run: "server",
    sync: false,
    subject: "sender",
    subjectAt: "uid", reach: REACH_ROOM,
    input: { room: ctx("string"), seq: ctx("number"), uid: ctx("string"), main: ctx("boolean"), text: ctx("string"), mentions: list("string[]") },
    output: { hit: scalar("boolean"), kw: scalar("string?"), lv: scalar("ReviewLevel?"), owner: scalar("string?"), issue: scalar("number?") },
    core: "core:review-keywords (协议 reviewHit, 只认主人本人)",
    issue: ISSUE,
  },
  // 完整性门禁 (#2025): 进待评审前列出缺的项 (空 = 齐了); core: 图 (每张标实截 / 示意), 直接链接, 负责人, 决策选项; 插件可加项 (如图链要 200) 或放宽
  "review.gate.check": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), title: ctx("string"), review: ctx("TodoReview") },
    output: { missing: list("string[]") },
    core: "core:review-complete (协议 reviewMissing)",
    issue: ISSUE,
  },
  // 流转 (#2025): 状态表上走一步 (提交, 重提, 点头, 驳回, 撤下, 追加原话, 换负责人); main 是 "主人本人在界面上点的"; core: 协议 reviewStep 的状态表, 走不了回 deny; 插件可改结果 (如驳回后改派), 加限制或短路
  "review.transition": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), by: ctx("string"), main: ctx("boolean"), now: ctx("number"), call: ctx("ReviewCall"), review: ctx("TodoReview"), missing: list("string[]"), why: scalar("string?"), diff: scalar("string?"), quote: ctx("ReviewQuote?") },
    output: { review: scalar("TodoReview?"), deny: scalar("string?") },
    core: "core:review-machine (协议 reviewStep)",
    issue: ISSUE,
  },
} as const satisfies Record<string, AopPointDef>;
