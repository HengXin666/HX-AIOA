import { CODEREVIEW_PLUGIN, findingStep, type CrLedgerOp, type CrRepo, type CrRun, type CrRunKey, type CrRunState, type CrStep } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import type { PluginContext } from "../plugins/sdk/types";
import { CR_DEBOUNCE_MS, CR_DUE_TIMER, CR_HALT_TEXT, CR_RUN, CR_SKIP } from "./constants";
import type { CodeReviewService } from "./plugin";
import { schedule, type CrScheduleIn, type CrScheduleOut, type VcsPrEvent } from "./points";
import { verifyPr } from "./publish";

// 排程 (#2273 S4): vcs.pr.event 进来对每个启用了这个仓库的账号定下一步; 连推只把 due 往后挪, 到点只审最后一个 head
const HALT = new Set<CrRunState>([CR_RUN.closed, CR_RUN.final, CR_RUN.stopped]);
const ENDS = new Set<VcsPrEvent["action"]>(["merged", "closed"]);

/** 新 run 的初始值: 还没审过, 轮数与次数从 0 起。 */
export const blankRun = (uid: string, e: VcsPrEvent, now: number): CrRun => ({ uid, repo: e.repo, number: e.number, state: CR_RUN.idle, head: e.head, base: e.base, reviewed: "", round: 0, replies: 0, misses: 0, due: 0, verdict: "", summary: "", updated: now });

/** codereview.run.schedule 的 core: 关掉与合入记 close; 重开把 closed 拉回 idle; 草稿, 已停, 到顶, head 没变的跳过; 其余防抖排 due。 */
export function scheduleCore(x: CrScheduleIn): CrScheduleOut {
  const { event: e, run, config, now } = x;
  if (ENDS.has(e.action)) return run && run.state !== CR_RUN.closed ? { close: true } : { skip: run ? CR_HALT_TEXT.closed : CR_SKIP.noRun };
  const reopen = e.action === "reopened" && run?.state === CR_RUN.closed;
  const state: CrRunState | undefined = reopen ? "idle" : run?.state;
  const flag = reopen ? { reopen } : {};
  if (e.draft) return { ...flag, skip: CR_SKIP.draft };
  if (state && HALT.has(state)) return { skip: CR_HALT_TEXT[state as keyof typeof CR_HALT_TEXT] };
  if (run && run.round >= config.rounds) return { ...flag, skip: CR_SKIP.top };
  // 在排或在跑的比最新看到的 head; 空闲的比上次审过的 head (重开后没审过的照样排)
  if (run && e.head === (state === CR_RUN.idle ? run.reviewed : run.head)) return { ...flag, skip: CR_SKIP.same };
  return { ...flag, due: now + CR_DEBOUNCE_MS };
}

/** PR 关掉时台账全进 closed, 重开时按关前状态恢复 (状态只经 findingStep)。 */
async function stepLedger(svc: CodeReviewService, key: CrRunKey, step: Extract<CrStep, "close" | "restore">): Promise<void> {
  const ops = (await svc.store!.ledger(key)).flatMap((f): CrLedgerOp[] => {
    const to = findingStep(f, step);
    return to ? [{ kind: "set", from: f.status, finding: to }] : [];
  });
  await svc.store!.applyLedger(key, ops);
}

/** 排程结果落库: 条件写, 输给并发时不重试 (下一个事件或到点会再看); 排了 due 就挂软闹钟。 */
async function apply(svc: CodeReviewService, ctx: PluginContext, uid: string, e: VcsPrEvent, run: CrRun | null, out: CrScheduleOut, now: number): Promise<void> {
  const store = svc.store!;
  const cur = run ?? blankRun(uid, e, now);
  const from = run ? run.state : null;
  if (out.close) {
    if (await store.putRun({ ...cur, state: CR_RUN.closed, due: 0, updated: now }, from)) await stepLedger(svc, cur, "close");
    return;
  }
  if (out.reopen) await stepLedger(svc, cur, "restore");
  const base = out.reopen ? { ...cur, state: CR_RUN.idle } : cur;
  if (out.due === undefined) return void (out.reopen ? await store.putRun({ ...base, updated: now }, from) : undefined);
  // 在跑的轮不在这里收: 到点开轮时按新 head 顶掉它 (dispatch.ts), 中间这 2 分钟它交上来的照常进台账
  if (await store.putRun({ ...base, state: CR_RUN.queued, head: e.head, base: e.base, due: out.due, updated: now }, from)) await ctx.timers.set(CR_DUE_TIMER, out.due, true);
}

/** 一个 PR 事件对一个账号排一次; 账号没启用插件, 仓库没配或没开就什么都不读。 */
async function scheduleFor(svc: CodeReviewService, core: Core, ctx: PluginContext, uid: string, e: VcsPrEvent, now: number): Promise<void> {
  if (!core.kernel.isEnabled(uid, CODEREVIEW_PLUGIN)) return;
  const config: CrRepo | null = await svc.repoOf(uid, e.repo, now);
  if (!config?.enabled) return;
  const key = { uid, repo: e.repo, number: e.number };
  const run = await svc.store!.run(key);
  const out = await schedule(core, { event: e, config, run, now }, scheduleCore);
  await apply(svc, ctx, uid, e, run, out, now);
}

export const SCHEDULE_ASPECTS: GrantAdvices<CodeReviewService> = {
  // 先让别的切面 (进度卡) 照常走; 排程出错只记日志, 不挡事件
  "vcs.pr.event": async (svc, jp, next, ctx) => {
    const out = await next();
    if (!svc.store) return out;
    const core = ctx.core();
    const now = Date.now();
    for (const uid of new Set(jp.input.users)) await scheduleFor(svc, core, ctx, uid, jp.input, now).catch((e: unknown) => console.error(`代码评审排程失败 ${jp.input.repo}#${jp.input.number}:`, e));
    return out;
  },
  // CI 跑完 (#2422): 这个 PR 评审通过且审的就是这个提交时验收一次, 别的 (没开评审, 需改, 审的是旧提交) 不读不写
  "vcs.checks.event": async (svc, jp, next, ctx) => {
    const out = await next();
    if (!svc.store) return out;
    const core = ctx.core();
    const x = jp.input;
    let handled = out.handled;
    for (const uid of new Set(x.users))
      for (const number of x.prs) {
        const run = await svc.store.run({ uid, repo: x.repo, number }).catch(() => null);
        if (run?.verdict !== "pass" || run.reviewed !== x.sha) continue;
        handled = true;
        const pr = await svc.prFor(core, { uid, repo: x.repo, number, base: run.base, head: run.head }).catch(() => null);
        await verifyPr(core, { uid, repo: x.repo, number, sha: x.sha, body: pr?.meta.body ?? "" }).catch((e: unknown) => console.warn(`验收落定失败 ${x.repo}#${number}:`, e));
      }
    return { handled };
  },
};
