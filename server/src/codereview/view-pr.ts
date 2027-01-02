import { MAX_VIEW_TEXT, type CrFindingStatus, type CrRoundState, type CrRun, type CrRunKey, type CrRunState, type CrSeverity, type ViewAction, type ViewNode, type ViewRow, type ViewSectionV113, type ViewTone } from "@hx-aioa/protocol";
import { revokeGrant } from "../ctx/grant-points";
import type { PluginContext } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { CR_DUE_TIMER, CR_ROUND, CR_RUN, CR_SHA_SHOWN, CR_STOPPED_BY_OWNER, CR_VIEW_CALL } from "./constants";
import type { ReviewStore } from "./store";

// 评审界面的 PR 一层: 状态词表, PR 行, 停止评审与再审一轮
type Badge = { text: string; tone: ViewTone; live?: boolean };
export const RUN_BADGE: Record<CrRunState, Badge> = {
  idle: { text: "空闲", tone: "default" },
  queued: { text: "排队中", tone: "warning" },
  running: { text: "评审中", tone: "primary", live: true },
  final: { text: "已给结论", tone: "success" },
  closed: { text: "已关", tone: "muted" },
  stopped: { text: "已停", tone: "danger" },
};
export const ROUND_BADGE: Record<CrRoundState, Badge> = {
  dispatched: { text: "进行中", tone: "primary", live: true },
  submitted: { text: "已交待发布", tone: "warning" },
  published: { text: "已发布", tone: "success" },
  expired: { text: "超时", tone: "danger" },
  failed: { text: "没开成", tone: "danger" },
};
export const SEVERITY: Record<CrSeverity, Badge> = { must: { text: "必须改", tone: "danger" }, should: { text: "建议改", tone: "warning" }, nit: { text: "顺手", tone: "muted" } };
export const FINDING: Record<CrFindingStatus, string> = { open: "待改", resolved: "已解决", wontfix: "不改", lost: "锚丢了", closed: "已关" };
export const KIND = { full: "首轮全量", follow: "跟进", reply: "只答线程" } as const;
export const MODE = { workspace: "工作区", diff: "只看 diff" } as const;
export const VERDICT = { pass: "通过", changes: "需改", "": "还没有" } as const;
export const VERDICT_TONE = { pass: "success", changes: "danger", "": "muted" } as const satisfies Record<keyof typeof VERDICT, ViewTone>;
const RUN_TITLE_MAX = 60;
// 能停的: 还会自动开轮的; 能再审一轮的: 停了或到顶的
const STOPPABLE = new Set<CrRunState>([CR_RUN.idle, CR_RUN.queued, CR_RUN.running]);
const RERUNNABLE = new Set<CrRunState>([CR_RUN.stopped, CR_RUN.final]);
const PR_PREFIX = "#";

/** 带 1.13 段头 (图标, 标签, 右上动作与 ⋯ 菜单) 的一块; SDK 的 section 帮手只收老字段。 */
export const block = (title: string, nodes: ViewNode[], head: ViewSectionV113 & { key?: string } = {}): ViewNode => ({ ...ui.section(title, nodes), ...head });
export const clip = (s: string, n = MAX_VIEW_TEXT) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const sha = (s: string) => (s ? s.slice(0, CR_SHA_SHOWN) : "无");
export const badge = (b: Badge) => ui.badge(b.text, b.tone, b.live);
export const prName = (k: CrRunKey) => `${k.repo}${PR_PREFIX}${k.number}`;
export const keyArgs = (k: CrRunKey, from?: string) => ({ repo: k.repo, number: k.number, ...(from ? { from } : {}) });

/** 这个 run 此刻能点的按钮: 停止评审 (会自动开轮的) 或再审一轮 (停了或到顶的)。 */
export function runActions(r: CrRun, from?: string): ViewAction[] {
  const args = keyArgs(r, from);
  if (STOPPABLE.has(r.state)) return [ui.action(CR_VIEW_CALL.stop, "停止评审", { tone: "danger", args, confirm: `停止评审 ${prName(r)}? 在跑的这一轮收掉, 之后推提交也不再自动审, 要点 "再审一轮" 才重开。`, pending: "停止中" })];
  if (RERUNNABLE.has(r.state)) return [ui.action(CR_VIEW_CALL.rerun, "再审一轮", { tone: "primary", icon: "refresh-cw", args, pending: "排队中" })];
  return [];
}

/** PR 列表的一行: 号与标题, 状态; 小事实固定顺序 (轮次, 结论, 更新, 评审 Agent) 各行同列; 点开有轮次进度与台账详情, 停 / 再审。 */
export function runRow(r: CrRun, limit: number, agent: string): ViewRow {
  return {
    id: prName(r),
    title: `${PR_PREFIX}${r.number} ${r.summary ? clip(r.summary, RUN_TITLE_MAX) : ""}`.trim(),
    badges: [badge(RUN_BADGE[r.state])],
    facts: [ui.cell("轮次", `${r.round}/${limit}`), ui.cell("结论", VERDICT[r.verdict], VERDICT_TONE[r.verdict]), { label: "更新", time: ui.time(r.updated, "ago") }, ui.cell("评审", agent || "还没派")],
    detail: [ui.progress(Math.min(r.round, limit), limit, { label: `已审 ${r.round}/${limit} 轮`, tone: RUN_BADGE[r.state].tone, ...(RUN_BADGE[r.state].live ? { live: true } : {}) })],
    actions: [ui.action(CR_VIEW_CALL.open, "台账详情", { icon: "list-checks", args: keyArgs(r) }), ...runActions(r)],
  };
}

async function revoke(ctx: PluginContext, grant: string): Promise<void> {
  const core = ctx.core();
  const g = grant ? core.ctx.store.grant(grant) : null;
  if (g) await revokeGrant(core, g, "end").catch((e: unknown) => console.warn(`收回评审令牌 ${grant} 失败:`, e));
}

/** 停止评审: run 记 stopped 不再自动开轮; 正在跑的这一轮记 failed 并收回令牌。条件写输了回 false。 */
export async function stopRun(store: ReviewStore, ctx: PluginContext, run: CrRun, now: number): Promise<boolean> {
  if (!STOPPABLE.has(run.state)) return false;
  if (!(await store.putRun({ ...run, state: CR_RUN.stopped, due: 0, updated: now }, run.state))) return false;
  // 在跑的可能是跟进轮也可能是答复轮
  for (const n of [`${run.round + 1}`, `r${run.replies + 1}`] as const) {
    const cur = await store.round(run, n);
    if (cur?.state === CR_ROUND.dispatched && (await store.moveRound({ ...cur, state: CR_ROUND.failed, done: now, meta: { ...(cur.meta ?? {}), why: CR_STOPPED_BY_OWNER } }, cur))) await revoke(ctx, cur.grant);
  }
  return true;
}

/** 再审一轮: 停了或到顶的 run 回到排队, 连续没审完清零, 马上到点 (计入轮数, 不占防抖); 提交没变时清掉审过的提交, 开的是跟进轮而不是答复轮。 */
export async function rerunRun(store: ReviewStore, ctx: PluginContext, run: CrRun, now: number): Promise<boolean> {
  if (!RERUNNABLE.has(run.state)) return false;
  const reviewed = run.head === run.reviewed ? "" : run.reviewed;
  if (!(await store.putRun({ ...run, state: CR_RUN.queued, reviewed, misses: 0, due: now, updated: now }, run.state))) return false;
  await ctx.timers.set(CR_DUE_TIMER, now, true);
  return true;
}
