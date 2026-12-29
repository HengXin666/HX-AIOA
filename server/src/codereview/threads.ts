import { CODEREVIEW_PLUGIN, CR_PENDING, crOurs, type CrHint, type CrRun } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices, GrantPoints } from "../ctx/grant-points";
import type { PluginContext } from "../plugins/sdk/types";
import { CR_DUE_TIMER, CR_OURS_WINDOW_MS, CR_REPLY_DELAY_MS, CR_REPLY_MAX, CR_RUN } from "./constants";
import type { CodeReviewService } from "./plugin";

// 切点 vcs.pr.thread 上认自己的线程 (#2273 设计第 5 节答复轮, 第 8.4 节): 别人的新回复排答复轮; GitHub 上的已解决判不出是谁关的, 只记 gh-resolved, 条目仍待核对
type ThreadIn = GrantPoints["vcs.pr.thread"]["in"];
const REPLYABLE = new Set<CrRun["state"]>([CR_RUN.idle, CR_RUN.queued]);

/** 有人在我们的线程里回复: 没有没审过的推送, 答复轮没用完, run 空闲或已在排答复轮时, 排到最后一条回复后 10 分钟。 */
async function queueReply(svc: CodeReviewService, ctx: PluginContext, run: CrRun, at: number): Promise<void> {
  if (run.round === 0 || run.head !== run.reviewed || run.replies >= CR_REPLY_MAX || !REPLYABLE.has(run.state)) return;
  const due = at + CR_REPLY_DELAY_MS;
  if (await svc.store!.putRun({ ...run, state: CR_RUN.queued, due, updated: at }, run.state)) await ctx.timers.set(CR_DUE_TIMER, due, true);
}

/** 一个账号的一个线程事件; 认出是自己的线程回 true。 */
async function onThread(svc: CodeReviewService, core: Core, ctx: PluginContext, uid: string, x: ThreadIn): Promise<boolean> {
  if (!core.kernel.isEnabled(uid, CODEREVIEW_PLUGIN) || !(await svc.repoOf(uid, x.repo))?.enabled) return false;
  const store = svc.store!;
  const key = { uid, repo: x.repo, number: x.number };
  const run = await store.run(key);
  if (!run) return false;
  const f = (await store.ledger(key)).find((y) => (x.thread && y.thread === x.thread) || (y.root > 0 && y.root === x.root));
  if (!f) return false;
  if (x.action === "created") {
    if (!crOurs(x.body ?? "")) await queueReply(svc, ctx, run, x.at);
    return true;
  }
  if (x.action === "edited") return true;
  const ours = x.at - f.ours < CR_OURS_WINDOW_MS;
  const hint: CrHint = x.action === "unresolved" ? "" : !ours && CR_PENDING.includes(f.status) ? "gh-resolved" : f.hint;
  if (hint !== f.hint) await store.applyLedger(key, [{ kind: "set", from: f.status, finding: { ...f, hint } }]);
  return true;
}

export const THREAD_ASPECTS: GrantAdvices<CodeReviewService> = {
  // 先让别的切面认; 出错只记日志, 不挡事件
  "vcs.pr.thread": async (svc, jp, next, ctx) => {
    const out = await next();
    if (!svc.store) return out;
    const core = ctx.core();
    let handled = out.handled;
    for (const uid of new Set(jp.input.users)) handled = (await onThread(svc, core, ctx, uid, jp.input).catch((e: unknown) => (console.error(`代码评审线程事件失败 ${jp.input.repo}#${jp.input.number}:`, e), false))) || handled;
    return { ...out, handled };
  },
};
