import { MAX_VIEW_LIST, MAX_VIEW_TEXT, type CrFinding, type CrFindingStatus, type CrRound, type CrRoundState, type CrRun, type CrRunKey, type CrRunState, type CrSeverity, type ViewAction, type ViewNode, type ViewRow, type ViewTone } from "@hx-aioa/protocol";
import { revokeGrant } from "../ctx/grant-points";
import type { PluginContext } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { CR_DUE_TIMER, CR_ROUND, CR_ROUNDS_DEFAULT, CR_RUN, CR_SHA_SHOWN, CR_STOPPED_BY_OWNER, CR_VIEW_CALL } from "./constants";
import type { ReviewStore } from "./store";

// 评审界面的 PR 一层 (#2273 S7): PR 行, 台账详情 (各轮与发现), 停止评审与再审一轮
type Badge = { text: string; tone: ViewTone; live?: boolean };
export const RUN_BADGE: Record<CrRunState, Badge> = {
  idle: { text: "空闲", tone: "default" },
  queued: { text: "排队中", tone: "warning" },
  running: { text: "评审中", tone: "primary", live: true },
  final: { text: "已给结论", tone: "success" },
  closed: { text: "已关", tone: "muted" },
  stopped: { text: "已停", tone: "danger" },
};
const ROUND_BADGE: Record<CrRoundState, Badge> = {
  dispatched: { text: "进行中", tone: "primary", live: true },
  submitted: { text: "已交待发布", tone: "warning" },
  published: { text: "已发布", tone: "success" },
  expired: { text: "超时", tone: "danger" },
  failed: { text: "没开成", tone: "danger" },
};
const SEVERITY: Record<CrSeverity, Badge> = { must: { text: "必须改", tone: "danger" }, should: { text: "建议改", tone: "warning" }, nit: { text: "顺手", tone: "muted" } };
const FINDING: Record<CrFindingStatus, string> = { open: "待改", resolved: "已解决", wontfix: "不改", lost: "锚丢了", closed: "已关" };
const KIND = { full: "首轮全量", follow: "跟进", reply: "只答线程" } as const;
const MODE = { workspace: "工作区", diff: "只看 diff" } as const;
const VERDICT = { pass: "通过", changes: "需改", "": "还没有" } as const;
// 能停的: 还会自动开轮的; 能再审一轮的: 停了或到顶的
const STOPPABLE = new Set<CrRunState>([CR_RUN.idle, CR_RUN.queued, CR_RUN.running]);
const RERUNNABLE = new Set<CrRunState>([CR_RUN.stopped, CR_RUN.final]);
const PR_PREFIX = "#";

export const clip = (s: string, n = MAX_VIEW_TEXT) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const sha = (s: string) => (s ? s.slice(0, CR_SHA_SHOWN) : "无");
const badge = (b: Badge) => ui.badge(b.text, b.tone, b.live);
export const prName = (k: CrRunKey) => `${k.repo}${PR_PREFIX}${k.number}`;
const keyArgs = (k: CrRunKey, from?: string) => ({ repo: k.repo, number: k.number, ...(from ? { from } : {}) });

/** 这个 run 此刻能点的按钮: 停止评审 (会自动开轮的) 或再审一轮 (停了或到顶的)。 */
export function runActions(r: CrRun, from?: string): ViewAction[] {
  const args = keyArgs(r, from);
  if (STOPPABLE.has(r.state)) return [ui.action(CR_VIEW_CALL.stop, "停止评审", { tone: "danger", args, confirm: `停止评审 ${prName(r)}? 在跑的这一轮收掉, 之后推提交也不再自动审, 要点 "再审一轮" 才重开。`, pending: "停止中" })];
  if (RERUNNABLE.has(r.state)) return [ui.action(CR_VIEW_CALL.rerun, "再审一轮", { tone: "primary", icon: "refresh-cw", args, pending: "排队中" })];
  return [];
}

/** PR 列表的一行: 号, 状态, 已审轮数, 最近提交; 点开有台账详情与停 / 再审。 */
export function runRow(r: CrRun, limit: number): ViewRow {
  return {
    id: prName(r),
    title: `${PR_PREFIX}${r.number}`,
    subtitle: r.summary ? clip(r.summary) : `结论 ${VERDICT[r.verdict]}`,
    badges: [badge(RUN_BADGE[r.state])],
    facts: [ui.cell("已审", `${r.round}/${limit} 轮`), ui.cell("最近提交", sha(r.head)), { label: "更新", time: ui.time(r.updated, "ago") }],
    actions: [ui.action(CR_VIEW_CALL.open, "台账详情", { icon: "list-checks", args: keyArgs(r) }), ...runActions(r)],
  };
}

function roundRow(r: CrRound): ViewRow {
  const m = r.meta ?? {};
  const why = m.why ?? m.wsBlock;
  return {
    id: r.n,
    title: `第 ${r.n} 轮 · ${KIND[r.kind]}`,
    subtitle: `${MODE[r.mode]}${m.agent ? `, ${m.agent}` : ""}`,
    badges: [badge(ROUND_BADGE[r.state])],
    facts: [ui.cell("提交", sha(r.head)), ui.cell("交了", `${r.tries} 次`), { label: "开始", time: ui.time(r.at, "datetime") }],
    ...(why ? { note: clip(why) } : {}),
  };
}

function findingRow(f: CrFinding): ViewRow {
  return {
    id: f.fp,
    title: clip(f.title),
    subtitle: `${f.path}:${f.line}`,
    value: FINDING[f.status],
    tone: f.status === "open" || f.status === "lost" ? "default" : "muted",
    dim: f.status === "resolved" || f.status === "closed",
    badges: [badge(SEVERITY[f.severity])],
    facts: [ui.cell("跟踪号", f.track), ui.cell("首见", `第 ${f.first} 轮`)],
    ...(f.url ? { links: [{ label: "GitHub 线程", url: f.url }] } : {}),
  };
}

const byAt = (a: CrRound, b: CrRound) => a.at - b.at;

/** 台账详情: 状态与结论, 停 / 再审 / 返回, 各轮, 发现 (逐轮收敛前只有闸门收下的那些)。 */
export async function prDetail(store: ReviewStore, k: CrRunKey): Promise<ViewNode[]> {
  const [run, repo] = await Promise.all([store.run(k), store.repo(k.uid, k.repo)]);
  const back = ui.action(CR_VIEW_CALL.home, "返回", { icon: "layers" });
  if (!run) return [ui.empty(`${prName(k)} 还没有评审记录`), ui.actions([back])];
  const [rounds, ledger] = await Promise.all([store.rounds(k), store.ledger(k)]);
  const limit = repo?.rounds ?? CR_ROUNDS_DEFAULT;
  const open = ledger.filter((f) => f.status === "open" || f.status === "lost").length;
  return [
    ui.section(prName(run), [
      ui.stats([ui.cell("状态", RUN_BADGE[run.state].text, RUN_BADGE[run.state].tone), ui.cell("已审", `${run.round}/${limit} 轮`), ui.cell("结论", VERDICT[run.verdict]), ui.cell("待改", String(open), open ? "warning" : "success")]),
      ui.kv([ui.cell("最近提交", sha(run.head)), ui.cell("审过的提交", sha(run.reviewed)), ui.cell("连续没审完", `${run.misses} 次`), { label: "更新", time: ui.time(run.updated, "datetime") }]),
      ...(run.summary ? [ui.text(clip(run.summary), { size: "s" })] : []),
      ui.actions([...runActions(run, CR_VIEW_CALL.open), back]),
    ]),
    ui.section(`各轮 · ${rounds.length}`, [ui.list([...rounds].sort(byAt).slice(-MAX_VIEW_LIST).map(roundRow), "还没开过轮")]),
    ui.section(`发现 · ${ledger.length}`, [ui.list(ledger.slice(0, MAX_VIEW_LIST).map(findingRow), "还没有发现")]),
  ];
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
