import { GITHUB_PLUGIN, type GithubFootprint, type GithubTrendResult, type PluginView, type ViewNode, type ViewRow } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import type { GithubService } from "./service";

// 足迹 (#1196 H9, 原 #142): 我新建的仓库 (区分 fork, 写上游) 与我 star 的仓库, 带时间, 点开 GitHub; 原来两端各手写 (Web gh/Footprint.tsx, 安卓 FootprintSection),
// 现在挂插槽 res.detail (GitHub 页整栏宽)。数据是走势结果里的 created / starred, 同 GithubAcct.trend, 不另取; 半小时同步后 pdata_sync (coll trend) 叫开着的界面重取
export const FOOTPRINT_VIEW = `${GITHUB_PLUGIN}.footprint`;
/** 每页先露几行, 其余收进 "再显示 N 个"; 一页至多几行 (多的去 GitHub 看)。两页合计不超过插槽 res.detail 的行数上限。 */
export const FOOT_SHOWN = 8;
export const FOOT_MAX = 20;

/** 足迹的日子 (主人时区): 今年写 "12-20", 往年写 "2025-12-20" (同原安卓 footDate)。 */
export function footDate(at: number, tz: string, now: number): string {
  const day = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  const d = day(at);
  return d.slice(0, 4) === day(now).slice(0, 4) ? d.slice(5) : d;
}

function row(f: GithubFootprint, star: boolean, tz: string, now: number): ViewRow {
  const origin = star ? "" : f.fork ? `fork 自 ${f.parent ?? "上游"}` : "自建";
  const sub = [origin, f.private ? "私有" : "", f.description ?? ""].filter(Boolean).join(" · ");
  return {
    id: `${star ? "s" : "c"}:${f.repo}`,
    title: f.repo,
    ...(sub ? { subtitle: sub } : {}),
    value: [f.stars !== undefined ? `★ ${f.stars}` : "", footDate(f.at, tz, now)].filter(Boolean).join(" · "),
    links: [{ label: "在 GitHub 打开", url: f.url }],
  };
}

function page(list: GithubFootprint[], star: boolean, more: string, tz: string, now: number): ViewNode[] {
  if (!list.length) return [ui.empty(star ? "还没有 star 过仓库" : "还没有新建仓库")];
  const rows = list.slice(0, FOOT_MAX).map((f) => row(f, star, tz, now));
  const nodes: ViewNode[] = [ui.list(rows.slice(0, FOOT_SHOWN))];
  if (rows.length > FOOT_SHOWN) nodes.push(ui.section(`再显示 ${rows.length - FOOT_SHOWN} 个`, [ui.list(rows.slice(FOOT_SHOWN))], { fold: true }));
  if (list.length > FOOT_MAX) nodes.push(ui.link(`其余 ${list.length - FOOT_MAX} 个在 GitHub 上看`, more));
  return nodes;
}

/** 走势结果 → 足迹界面: "新建仓库 N" "Star N" 两页 (没新建过时默认停在 Star 页); 两样都没有给一句空态。 */
export function footprintView(t: GithubTrendResult, tz = "UTC", now = Date.now()): PluginView {
  const opt = { refresh: { data: true } };
  if (!t.created.length && !t.starred.length) return ui.view([ui.empty(t.login ? "还没有新建或 star 过仓库" : "还没同步到 GitHub 动态, 授权后半小时内出现")], opt);
  const home = `https://github.com/${t.login}`;
  const tabs = [ui.tab("new", "新建仓库", page(t.created, false, `${home}?tab=repositories`, tz, now), String(t.created.length)), ui.tab("star", "Star", page(t.starred, true, `${home}?tab=stars`, tz, now), String(t.starred.length))];
  return ui.view([ui.tabs(t.created.length ? tabs : [tabs[1]!, tabs[0]!])], opt);
}

export async function renderFootprint(svc: GithubService, uid: string, tz: string, now = Date.now()): Promise<PluginView> {
  return footprintView((await svc.of(uid).trend(tz, now)).body, tz, now);
}
