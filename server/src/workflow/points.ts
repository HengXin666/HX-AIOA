import { WF_CHANGES, WF_DAILY_MAX, WF_SECTION_CODE, parseReview, reviewComment, reviewRoute, wfReviewTitle, wfRunKey, type WfHandoff, type WfRun } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { DAY_MS } from "../constants";
import type { Core } from "../core";
import { sendSession, type GrantPoints } from "../ctx/grant-points";
import { aop } from "../aop/run";
import { say, sayPart } from "../prompts/book";
import { ERR_WF_DAILY, ERR_WF_GATEWAY, ERR_WF_REVIEWER, ERR_WF_STORE, PR_COMMENT, WF_ALERT_SOURCE, WF_ISSUE_SEP, WF_NO_ISSUE, WF_PROMPT_REVIEW, WF_PROMPT_ROLLBACK, WF_ROUTE, WF_START, WF_STATE_FAILED, WF_STATE_SETTLED, WF_STATE_STARTED, WF_VERDICT } from "./constants";

type In<P extends keyof GrantPoints> = GrantPoints[P]["in"];
const flag = (b: boolean) => (b ? "1" : "");
const lines = (xs: readonly string[]) => xs.join("\n");
const SHA_SHOWN = 7;
const prVars = (r: { repo: string; number: number; sha: string; url: string; title: string }) => ({ repo: r.repo, number: String(r.number), sha: r.sha.slice(0, SHA_SHOWN), url: r.url, title: r.title });

/** 交接物渲染成评审会话的第一条 (提示词 workflow-review, 主人可在提示词页覆盖)。 */
export function reviewPrompt(core: Core, h: WfHandoff): string {
  const issues = h.issues.map((i) => `#${i.number} ${i.title}\n\n${i.body}${i.brief ? `\n\n${i.brief}` : ""}`).join(WF_ISSUE_SEP) || WF_NO_ISSUE;
  return say(core.prompts, WF_PROMPT_REVIEW, { ...prVars(h.pr), author: h.pr.author, body: h.pr.body, files: lines(h.files), issues, shots: lines(h.shots), diff: h.diff, truncated: flag(h.diffTruncated), ui: flag(h.gates.ui), billing: flag(h.gates.billing), newFiles: lines(h.gates.newFiles) });
}

/** 切点 agent.workflow.start: core 去重 (同一 repo#pr@sha 只评一次, 失败的可重来), 日上限, 按评审令牌的网关账号经 agent.session.send 新开对话, 记运行。 */
export const startWorkflow = (core: Core, x: In<typeof WF_START>) =>
  aop.run(core, WF_START, x, async ({ handoff: h, now }) => {
    const store = core.workflow;
    if (!store) return { error: ERR_WF_STORE };
    const key = wfRunKey(h.pr.repo, h.pr.number, h.pr.sha);
    const old = await store.get(key);
    if (old && old.state !== WF_STATE_FAILED) return { duplicate: true, run: old };
    const since = now - DAY_MS;
    if ((await store.recent(since)) >= WF_DAILY_MAX) return { error: ERR_WF_DAILY };
    const grant = core.ctx.store.grant(h.reviewer);
    if (!grant || grant.expires <= now) return { error: ERR_WF_REVIEWER };
    const t = grant.target;
    if (!t?.gateway || !t.accountId) return { error: ERR_WF_GATEWAY };
    const { repo, number, sha, url, title } = h.pr;
    const r: WfRun = { key, repo, number, sha, node: "review", attempt: (await store.attempts(repo, number, key)) + 1, state: WF_STATE_STARTED, session: { gateway: t.gateway, accountId: t.accountId, projectId: "" }, uid: grant.uid, reviewer: grant.id, name: grant.name, alert: h.alert, ...(h.authorSession ? { author: h.authorSession } : {}), url, title, rollbacks: await store.changes(repo, number, key), at: now };
    if (!(await store.claim(r, { since, max: WF_DAILY_MAX }))) {
      // 占位没成: 别人先占了就是重复, 否则是并发把日上限占满了
      const cur = await store.get(key);
      return cur && cur.state !== WF_STATE_FAILED ? { duplicate: true, run: cur } : { error: ERR_WF_DAILY };
    }
    try {
      const out = await sendSession(core, { uid: grant.uid, gateway: t.gateway, agentId: t.agentId, accountId: t.accountId, title: wfReviewTitle(number, sha), text: reviewPrompt(core, h) });
      const bound: WfRun = { ...r, session: { gateway: t.gateway, accountId: out.accountId ?? t.accountId, projectId: out.projectId ?? "" } };
      await store.bind(bound);
      return { run: bound };
    } catch (e) {
      await store.fail(r, Date.now());
      throw e;
    }
  });

/** 切点 vcs.pr.comment: core 不发 (posted false); 代码托管授权插件 (hengxin666.gh) 一层以 uid 的授权发。 */
export const prComment = (core: Core, x: In<typeof PR_COMMENT>) => aop.run(core, PR_COMMENT, x, async () => ({ posted: false }));

/** 切点 agent.workflow.route: core 按协议 reviewRoute; 回滚经 agent.session.send 发回作者会话 (令牌有网关目标时), 告警经 pipeline 进告警群。 */
export const routeWorkflow = (core: Core, x: In<typeof WF_ROUTE>) =>
  aop.run(core, WF_ROUTE, x, async ({ run: r, verdict, review }) => {
    // r.rollbacks 是落定后的累计需改次数, 去向按这次之前的算
    const route = reviewRoute(r.rollbacks - (verdict === WF_CHANGES ? 1 : 0), verdict);
    const vars = { ...prVars(r), count: String(r.rollbacks) };
    if (route === "rollback") {
      const author = r.author ? core.ctx.store.grant(r.author) : null;
      const t = author?.target;
      if (author && t?.gateway) {
        const text = sayPart(core.prompts, WF_PROMPT_ROLLBACK, "rollback", { ...vars, review });
        await sendSession(core, { uid: author.uid, gateway: t.gateway, agentId: t.agentId, ...(t.accountId ? { accountId: t.accountId } : {}), ...(t.projectId ? { projectId: t.projectId } : {}), title: wfReviewTitle(r.number, r.sha), text }).catch((e: unknown) => console.warn("评审需改发回作者会话失败:", e));
      }
    } else if (route === "alert") {
      const input = messageInput({ text: sayPart(core.prompts, WF_PROMPT_ROLLBACK, "warn", { ...vars, verdict: verdict ?? "" }) });
      if (typeof input !== "string") await core.pipeline.fromInput({ ...input, channel: r.alert }, { source: WF_ALERT_SOURCE, sourceInfo: null }).catch((e: unknown) => console.warn("评审告警进群失败:", e));
    }
    return { route };
  });

/** 切点 agent.workflow.verdict: core 用协议 parseReview 切段, 没有代码评审段不落定 (等下一条回复); 落定后每段过 vcs.pr.comment, 再过 agent.workflow.route 并记下去向。 */
export const verdictWorkflow = (core: Core, x: In<typeof WF_VERDICT>) =>
  aop.run(core, WF_VERDICT, x, async ({ run: r, text, status }) => {
    const store = core.workflow;
    if (!store) return { verdict: null, posted: 0 };
    if (status !== "done") {
      await store.fail(r, Date.now());
      return { verdict: null, posted: 0 };
    }
    const review = parseReview(text);
    if (!review.sections.some((s) => s.name === WF_SECTION_CODE)) return { verdict: null, posted: 0 };
    const verdict = review.verdict;
    const done: WfRun = { ...r, state: WF_STATE_SETTLED, rollbacks: (await store.changes(r.repo, r.number, r.key)) + (verdict === WF_CHANGES ? 1 : 0), doneAt: Date.now(), ...(verdict ? { verdict } : {}) };
    if (!(await store.settle(done))) return { verdict, posted: 0 };
    let posted = 0;
    for (const s of review.sections) {
      const out = await prComment(core, { uid: r.uid, repo: r.repo, number: r.number, body: reviewComment(s, r.name, r.sha) }).catch((e: unknown) => (console.warn("评审评论没发出:", e), { posted: false }));
      if (out.posted) posted++;
    }
    const { route } = await routeWorkflow(core, { run: done, verdict, review: text });
    await store.routed({ ...done, route });
    return { verdict, posted };
  });

/** agent.reply.archive 的 core 先调: 这条网关回复所在对话是还没落定的评审运行 (且网关是评审令牌颁发人的), 交给 agent.workflow.verdict。 */
export async function reviewArchive(core: Core, x: In<"agent.reply.archive">): Promise<void> {
  const r = await core.workflow?.started(x.gateway, x.accountId, x.projectId);
  if (r && r.uid === x.uid) await verdictWorkflow(core, { run: r, text: x.text, status: x.status });
}
