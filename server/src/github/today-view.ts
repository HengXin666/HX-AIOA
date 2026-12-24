import { GITHUB_PLUGIN, type GithubActivityResult, type GithubReposResult, type PluginView, type ViewRow } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { CI_TEXT, CI_TONE } from "./repos-view";
import type { GithubService } from "./service";

// GitHub 今天 (#1361): 原来两端各手写 (Web overview/gh/Today.tsx 进铃铛与 GitHub 页, 安卓 GithubOverviewCard 与 TodayCard), 现在挂 overview.card;
// 铃铛按挂载 id 只画这一张 (入口由铃铛的外框给到 GitHub 页), GitHub 页画本插件全部 overview.card
export const TODAY_VIEW = `${GITHUB_PLUGIN}.today`;
/** overview.card 列表最多 5 行。 */
export const TODAY_ROWS = 5;
const MIN_MS = 60_000;
const DAY_MS = 86_400_000;

/** IANA 时区在 at 时刻的东区分钟数 (北京时间 480)。 */
export function zoneMinutes(tz: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(at);
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  const local = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
  return Math.round((local - Math.floor(at / MIN_MS) * MIN_MS) / MIN_MS);
}

/** 主人时区里今天零点。 */
export function todayStart(tz: string, now: number): number {
  const off = zoneMinutes(tz, now) * MIN_MS;
  return Math.floor((now + off) / DAY_MS) * DAY_MS - off;
}

/** 主人时区里的 时:分 (今天的动态都在今天, 不必写日期)。 */
export const clockOf = (tz: string, at: number): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

function row(i: GithubActivityResult["items"][number], tz: string): ViewRow {
  return {
    id: i.id,
    title: i.title,
    subtitle: i.repo.slice(i.repo.indexOf("/") + 1),
    value: clockOf(tz, i.ts),
    tone: "muted",
    time: ui.time(i.ts, "ago"),
    ...(i.url ? { links: [{ label: "在 GitHub 打开", url: i.url }] } : {}),
  };
}

/** 今天的动态与关注仓库 → 界面: 提交, 推送, 开放 PR, 最新 CI 一排, 今天的几条动态; 没令牌也没仓库时一句空态。 */
export function todayView(act: GithubActivityResult, repos: GithubReposResult, tz: string): PluginView {
  const opt = { refresh: { data: true } };
  if (!repos.repos.length && !act.items.length) return ui.view([ui.empty("还没有关注的仓库, 授权 GitHub 并选择仓库后这里显示今天的提交与 CI")], opt);
  const ci = repos.repos.flatMap((r) => (r.ci ? [r.ci] : [])).sort((a, b) => b.at - a.at)[0];
  const stats = ui.stats([
    ui.cell("今天提交", String(act.stats.commits), "primary"),
    ui.cell("推送", String(act.stats.pushes)),
    ui.cell("开放 PR", String(repos.repos.reduce((n, r) => n + r.openPrs, 0))),
    ci ? { label: "最新 CI", value: CI_TEXT[ci.status], tone: CI_TONE[ci.status], hint: [ci.workflow, ci.branch].filter(Boolean).join(" · ") } : ui.cell("最新 CI", "未知", "muted"),
  ]);
  const items = [...act.items].sort((a, b) => b.ts - a.ts).slice(0, TODAY_ROWS).map((i) => row(i, tz));
  return ui.view([stats, items.length ? ui.list(items) : ui.empty("今天还没有动静")], { ...opt, title: act.login ? `今天, @${act.login}` : "今天" });
}

export async function renderToday(svc: GithubService, uid: string, tz: string, now = Date.now()): Promise<PluginView> {
  const acct = svc.of(uid);
  const [act, repos] = await Promise.all([acct.activity(todayStart(tz, now), now + MIN_MS), acct.repos()]);
  return todayView(act, repos, tz);
}
