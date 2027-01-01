import { GITHUB_PLUGIN, type GithubTrendPoint, type GithubTrendResult, type PluginView, type ViewNode } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { pushPData } from "../plugins/notify";
import { ui } from "../plugins/sdk/view";
import { readHeat } from "./heat-view";
import type { GithubService } from "./service";
import { trendSync } from "./vcs-points";

// 每日动态 (#1259 每日柱状图, H9 第三块; #1196 并入提交热力): 原来两端各手写 "走势" 与 "提交热力", 现在由这里拼, 挂插槽 overview.card
export const DAILY_VIEW = `${GITHUB_PLUGIN}.daily`;
// 单仓库走势 (#1291): 挂插槽 repo.detail, 宿主给 ctx repo; 原来两端仓库页各手写 (Web DevTrend, 安卓 RepoTrendCard)
export const REPO_VIEW = `${GITHUB_PLUGIN}.repo`;
// pdata_sync 的集合名: 走势不存 pdata, 只借这一帧叫开着的界面重取
export const TREND_COLL = "trend";
// "2026-12-11" → "12-11"
const MONTH_AT = 5;
const TENTH = 10;

const sum = (ps: GithubTrendPoint[], f: (p: GithubTrendPoint) => number) => ps.reduce((n, p) => n + f(p), 0);
const short = (label: string) => label.slice(MONTH_AT) || label;
const mean = (n: number, k: number) => (k ? Math.round((n * TENTH) / k) / TENTH : 0);

/**
 * 头部 (1.13, #2438): 14 天提交是一张指标卡 (带每天的小走势, 日均写在提示), PR 合入与 Issue 关闭仍是一排小格;
 * 老端由宿主把指标卡降级成单格的 stats。
 */
function headNodes(ps: GithubTrendPoint[], commits: number, merged: number, closed: number): ViewNode[] {
  return [
    { t: "metric", label: "14 天提交", value: String(commits), unit: "次", spark: ps.map((p) => p.commits), hint: `日均 ${mean(commits, ps.length)}`, tone: "primary" },
    ui.stats([ui.cell("PR 合入", String(merged), merged ? "success" : "muted"), ui.cell("Issue 关闭", String(closed), closed ? "success" : "muted")]),
  ];
}

/** 近 12 周提交: 面积图 (1.13 chart), 老端宿主降级成两列的表。 */
const weeksChart = (ws: GithubTrendPoint[], weekly: number): ViewNode => ({ t: "chart", kind: "area", title: `近 12 周提交 · ${weekly} 次`, unit: "次", labels: ws.map((p) => short(p.label)), series: [{ name: "提交", values: ws.map((p) => p.commits) }] });

/** 走势结果 → 界面: 指标卡与一排合计, 提交热力 (heat 给了才有, #1196), 近 14 天提交 (今天高亮, 日均虚线), PR / Issue 堆叠, 评论, 近 12 周提交面积图; 都是 0 时一句空态。 */
export function dailyView(t: GithubTrendResult, heat: ViewNode[] = [], sync = ""): PluginView {
  const opt = { refresh: { data: true } };
  const ps = t.days.points;
  const ws = t.weeks.points;
  const labels = ps.map((p) => short(p.label));
  const commits = sum(ps, (p) => p.commits);
  const merged = sum(ps, (p) => p.prMerged);
  const closed = sum(ps, (p) => p.issueClosed);
  const prAll = merged + sum(ps, (p) => p.prOpened + p.prClosed);
  const issueAll = closed + sum(ps, (p) => p.issueOpened + p.issueDropped);
  const comments = sum(ps, (p) => p.prComments + p.issueComments);
  const weekly = sum(ws, (p) => p.commits);
  if (!ps.length || commits + prAll + issueAll + comments + weekly === 0)
    return heat.length ? ui.view(heat, opt) : ui.view([ui.empty(t.login ? "最近 12 周还没有提交, PR, Issue 与评论" : "还没同步到 GitHub 动态, 授权并选好仓库后半小时内出现")], opt);
  const avg = mean(commits, ps.length);
  const best = ps.reduce((a, b) => (b.commits > a.commits ? b : a), ps[0]!);
  const nodes: ViewNode[] = [
    ...headNodes(ps, commits, merged, closed),
    ...heat,
    ui.bars(labels, [{ label: "提交", values: ps.map((p) => p.commits) }], {
      title: "提交",
      value: `${commits} 次`,
      ...(avg > 0 ? { avg } : {}),
      note: [best.commits ? `最多 ${short(best.label)} · ${best.commits} 次` : "这 14 天还没有提交", t.backfill.done ? "" : "正在补更早的记录, 早些的格子可能偏少", sync].filter(Boolean).join("; "),
    }),
  ];
  if (prAll)
    nodes.push(
      ui.bars(labels, [
        { label: "合入", values: ps.map((p) => p.prMerged), tone: "success" },
        { label: "新开", values: ps.map((p) => p.prOpened), tone: "primary" },
        { label: "没合入就关", values: ps.map((p) => p.prClosed), tone: "danger" },
      ], { title: "PR", value: `${merged} 合入` }),
    );
  if (issueAll)
    nodes.push(
      ui.bars(labels, [
        { label: "完成", values: ps.map((p) => p.issueClosed), tone: "success" },
        { label: "新开", values: ps.map((p) => p.issueOpened), tone: "warning" },
        { label: "未完成就关", values: ps.map((p) => p.issueDropped), tone: "muted" },
      ], { title: "Issue", value: `${closed} 关闭` }),
    );
  if (comments) {
    const note = t.days.received > 0 ? `新开的 Issue / PR 收到 ${t.days.received} 条评论` : "PR 与 Issue 里我发的评论";
    nodes.push(ui.bars(labels, [{ label: "评论", values: ps.map((p) => p.prComments + p.issueComments), tone: "warning" }], { title: "评论", value: `${comments} 条`, note }));
  }
  if (ws.length) nodes.push(weeksChart(ws, weekly));
  return ui.view(nodes, opt);
}

/** 快照停更或部分没拿到时的一句 (切点 github.trend.sync, #2074); 新鲜时为空, 不多占一行。 */
export async function syncNote(core: Core | undefined, uid: string, t: GithubTrendResult, tz: string, now: number): Promise<string> {
  if (!core) return "";
  const r = await trendSync(core, { uid, now, tz, ...(t.syncedAt ? { syncedAt: t.syncedAt } : {}), ...(t.errors ? { errors: t.errors } : {}) });
  return r.state === "stale" || r.state === "partial" ? r.label : "";
}

export async function renderDaily(svc: GithubService, uid: string, tz: string, now = Date.now(), core?: Core): Promise<PluginView> {
  const [t, heat] = await Promise.all([svc.of(uid).trend(tz, now), readHeat(svc, uid, tz, now)]);
  return dailyView(t.body, heat, await syncNote(core, uid, t.body, tz, now));
}

/** 一段时间 (14 天或 12 周) 的各张柱, 末尾一段默认收起的 "详细": PR / Issue / 评论 的柱 (右轴) + 提交线 (左轴), 同迁移前的双轴合一图。 */
function spanNodes(ps: GithubTrendPoint[], unit: string, received: number, backfill: boolean, sync = ""): ViewNode[] {
  const labels = ps.map((p) => short(p.label));
  const commits = sum(ps, (p) => p.commits);
  const merged = sum(ps, (p) => p.prMerged);
  const closed = sum(ps, (p) => p.issueClosed);
  const prs = ps.map((p) => p.prMerged + p.prOpened + p.prClosed);
  const issues = ps.map((p) => p.issueClosed + p.issueOpened + p.issueDropped);
  const talk = ps.map((p) => p.prComments + p.issueComments);
  const avg = mean(commits, ps.length);
  const best = ps.reduce((a, b) => (b.commits > a.commits ? b : a), ps[0]!);
  const nodes: ViewNode[] = [
    ui.bars(labels, [{ label: "提交", values: ps.map((p) => p.commits) }], {
      title: "提交",
      value: `${commits} 次`,
      ...(avg > 0 ? { avg } : {}),
      note: [best.commits ? `最多 ${short(best.label)} · ${best.commits} 次` : `这段时间还没有提交`, unit === "周" ? "每格是一周, 标的是那周周一" : "", backfill ? "" : "正在补更早的记录, 早些的格子可能偏少", sync].filter(Boolean).join("; "),
    }),
  ];
  if (prs.some(Boolean))
    nodes.push(ui.bars(labels, [
      { label: "合入", values: ps.map((p) => p.prMerged), tone: "success" },
      { label: "新开", values: ps.map((p) => p.prOpened), tone: "primary" },
      { label: "没合入就关", values: ps.map((p) => p.prClosed), tone: "danger" },
    ], { title: "PR", value: `${merged} 合入` }));
  if (issues.some(Boolean))
    nodes.push(ui.bars(labels, [
      { label: "完成", values: ps.map((p) => p.issueClosed), tone: "success" },
      { label: "新开", values: ps.map((p) => p.issueOpened), tone: "warning" },
      { label: "未完成就关", values: ps.map((p) => p.issueDropped), tone: "muted" },
    ], { title: "Issue", value: `${closed} 关闭` }));
  const c = talk.reduce((a, b) => a + b, 0);
  if (c) nodes.push(ui.bars(labels, [{ label: "评论", values: talk, tone: "warning" }], { title: "评论", value: `${c} 条`, ...(received > 0 ? { note: `新开的 Issue / PR 收到 ${received} 条评论` } : {}) }));
  nodes.push(
    ui.section("详细", [
      ui.bars(labels, [
        { label: "PR", values: prs, tone: "primary" },
        { label: "Issue", values: issues, tone: "warning" },
        { label: "评论", values: talk, tone: "muted" },
      ], { line: { label: "提交", values: ps.map((p) => p.commits), tone: "success" }, note: `提交看左轴, PR / Issue / 评论看右轴; 每格是一${unit}` }),
    ], { fold: true, summary: "提交与 PR / Issue / 评论 叠在一张图" }),
  );
  return nodes;
}

/** 单仓库页 (#1291, #1300): 指标卡与一排合计, 再分 "14 天" "12 周" 两页, 各带收起的双轴 "详细" (迁移前两端都有的切换与合一图)。 */
export function repoView(t: GithubTrendResult, sync = ""): PluginView {
  const opt = { refresh: { data: true } };
  const ps = t.days.points;
  const ws = t.weeks.points;
  const all = (xs: GithubTrendPoint[]) => sum(xs, (p) => p.commits + p.prMerged + p.prOpened + p.prClosed + p.issueClosed + p.issueOpened + p.issueDropped + p.prComments + p.issueComments);
  if (!ps.length || all(ps) + all(ws) === 0) return ui.view([ui.empty(t.login ? "最近 12 周还没有提交, PR, Issue 与评论" : "还没同步到 GitHub 动态, 授权并选好仓库后半小时内出现")], opt);
  const commits = sum(ps, (p) => p.commits);
  const merged = sum(ps, (p) => p.prMerged);
  const closed = sum(ps, (p) => p.issueClosed);
  const tabs = [ui.tab("d14", "14 天", spanNodes(ps, "天", t.days.received, t.backfill.done, sync))];
  if (ws.length) tabs.push(ui.tab("w12", "12 周", spanNodes(ws, "周", t.weeks.received, t.backfill.done, sync), `${sum(ws, (p) => p.commits)} 提交`));
  return ui.view([
    ...headNodes(ps, commits, merged, closed),
    ui.tabs(tabs),
  ], opt);
}

/** 单仓库页: 同一个走势只算这个仓库的行 (GithubAcct.trend 带 repo); ctx 来自客户端, 只当本账号数据里的键。 */
export async function renderRepoTrend(svc: GithubService, uid: string, tz: string, repo: string, now = Date.now(), core?: Core): Promise<PluginView> {
  if (!repo) return ui.view([ui.empty("从 GitHub 仓库页打开才有这个仓库的走势")]);
  const t = (await svc.of(uid).trend(tz, now, repo)).body;
  return repoView(t, await syncNote(core, uid, t, tz, now));
}

/** 半小时同步跑完一个账号: 走势可能变了, 推 pdata_sync 叫开着的界面重取 (不轮询)。 */
export function trendChanged(core: Core, uid: string): void {
  pushPData(core, uid, GITHUB_PLUGIN, TREND_COLL, Date.now());
}
