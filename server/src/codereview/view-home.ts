import { MAX_BARS, type CrRepo, type CrRun, type ViewNode} from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { CR_ROUNDS_DEFAULT } from "./constants";
import type { CrPoolOut } from "./points";
import type { CrRoundBrief } from "./store";
import { block, runRow, VERDICT } from "./view-pr";
import { CR_REPOS_KEY, reposNode } from "./view-repo";

// 评审总览: 指标行, 逐轮收敛与结论分布, 仓库卡, 按仓库分组的 PR 行; 每块一个 key, 按钮只换动到的块
export const HOME_KEY = { kpi: "cr-kpi", trend: "cr-trend", repos: CR_REPOS_KEY, runs: "cr-runs" } as const;
export type HomeKey = (typeof HOME_KEY)[keyof typeof HOME_KEY];
export type HomeData = { repos: CrRepo[]; runs: CrRun[]; pools: CrPoolOut; rounds: CrRoundBrief[] };

const LIVE = new Set<CrRun["state"]>(["running", "queued"]);
const NUMBERED = /^\d+$/;
const DONE_ROUND = new Set<CrRoundBrief["state"]>(["submitted", "published"]);
const TREND_NOTE = "最近交过结果的各轮里, 按轮次把所有 PR 的新开与判已解决条数加起来; 新开往后越来越少就是在收敛";
const runKey = (r: { repo: string; number: number }) => `${r.repo}#${r.number}`;
const shortName = (repo: string) => repo.slice(repo.indexOf("/") + 1);
const live = (runs: CrRun[]) => runs.filter((r) => LIVE.has(r.state)).length;

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of xs) (out.get(key(x)) ?? out.set(key(x), []).get(key(x))!).push(x);
  return out;
}

function kpiNode(d: HomeData): ViewNode {
  const on = d.repos.filter((r) => r.enabled).length;
  const changes = d.runs.filter((r) => r.verdict === "changes").length;
  const pass = d.runs.filter((r) => r.verdict === "pass").length;
  const n = live(d.runs);
  return ui.stats([ui.cell("启用仓库", `${on} / ${d.repos.length}`), ui.cell("评审中", String(n), n ? "primary" : undefined), ui.cell("结论需改", String(changes), changes ? "danger" : undefined), ui.cell("结论通过", String(pass), pass ? "success" : undefined)], { key: HOME_KEY.kpi });
}

/** 逐轮收敛 (各轮次新开 / 解决之和) 与每个仓库的结论分布, 两张等高的卡并排。 */
function trendNode(d: HomeData): ViewNode {
  const done = d.rounds.filter((r) => NUMBERED.test(r.n) && DONE_ROUND.has(r.state));
  const last = Math.min(MAX_BARS, Math.max(0, ...done.map((r) => Number(r.n))));
  const labels = Array.from({ length: last }, (_, i) => `第${i + 1}轮`);
  const sum = (pick: (r: CrRoundBrief) => number) => labels.map((_, i) => done.filter((r) => Number(r.n) === i + 1).reduce((a, r) => a + pick(r), 0));
  const found = sum((r) => r.found);
  const trend = block("逐轮收敛", [
    ui.bars(labels, [{ label: "新开", values: found, tone: "warning" }, { label: "解决", values: sum((r) => r.resolved), tone: "success" }], { value: `近 ${done.length} 轮新开 ${found.reduce((a, b) => a + b, 0)} 条`, note: TREND_NOTE, empty: "还没有交过结果的轮" }),
  ], { icon: "activity" });
  const byRepo = [...groupBy(d.runs, (r) => r.repo)].slice(0, MAX_BARS);
  const count = (v: CrRun["verdict"]) => byRepo.map(([, list]) => list.filter((r) => r.verdict === v).length);
  const verdicts = block("结论分布", [
    ui.bars(byRepo.map(([repo]) => shortName(repo)), [{ label: VERDICT.pass, values: count("pass"), tone: "success" }, { label: VERDICT.changes, values: count("changes"), tone: "danger" }, { label: VERDICT[""], values: count(""), tone: "muted" }], { value: `${d.runs.length} 个 PR`, note: "每个仓库的 PR 按最新结论分: 通过, 需改, 还没有结论", empty: "还没有评审过的 PR" }),
  ], { icon: "gauge" });
  return { t: "columns", cols: 2, key: HOME_KEY.trend, nodes: [trend, verdicts] };
}

/** 每个 PR 最近一轮派给的评审 Agent (最近几轮的摘要里, 新的在前)。 */
function agents(rounds: CrRoundBrief[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rounds) if (r.agent && !out.has(runKey(r))) out.set(runKey(r), r.agent);
  return out;
}

function runsNode(d: HomeData): ViewNode {
  const limit = new Map(d.repos.map((r) => [r.repo, r.rounds]));
  const who = agents(d.rounds);
  const groups = [...groupBy(d.runs, (r) => r.repo)].map(([repo, list]) =>
    ui.group(repo, [ui.list(list.map((r) => runRow(r, limit.get(repo) ?? CR_ROUNDS_DEFAULT, who.get(runKey(r)) ?? "")))], { icon: "git-pull-request", count: `评审中 ${live(list)} / ${list.length}` }),
  );
  return ui.section("PR 评审", groups.length ? groups : [ui.empty("还没有评审过的 PR: 配好仓库后, PR 打开或推了新提交会自动排队")], { key: HOME_KEY.runs });
}

export const HOME_BLOCKS: Record<HomeKey, (d: HomeData) => ViewNode> = {
  [HOME_KEY.kpi]: kpiNode,
  [HOME_KEY.trend]: trendNode,
  [HOME_KEY.repos]: (d) => {
    const by = groupBy(d.runs, (r) => r.repo);
    return reposNode(d.repos, d.pools, (repo) => ({ runs: by.get(repo)?.length ?? 0, live: live(by.get(repo) ?? []) }));
  },
  [HOME_KEY.runs]: runsNode,
};
