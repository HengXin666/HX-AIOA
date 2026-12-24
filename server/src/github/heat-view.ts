import { GITHUB_PLUGIN, type GithubHeatmap, type ViewNode } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { pushPData } from "../plugins/notify";
import { ui } from "../plugins/sdk/view";
import { dateIn } from "./heatmap";
import type { GithubService } from "./service";

// 提交热力 (#1196 H9 第四块): 原来两端各手写 (安卓 GithubHeatCard, Web overview/gh/Heat), 现在由这里拼成一个 heat 节点,
// 放进每日动态卡 (trend-view.ts, overview.card): 插槽每个插件最多挂 2 个, 本插件已挂未合入分支与每日动态, 不另开第三张
// pdata_sync 的集合名: 热力不存 pdata, 只借这一帧叫开着的界面重取
export const HEAT_COLL = "heat";
const DAY_MS = 24 * 3600_000;
const WEEK = 7;
// "2026-12-24" → "12-24"
const MONTH_AT = 5;

const back = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);

/** 到 today 为止连续有提交的天数; 今天还没提交就从昨天往前数 (同原安卓 heatStreak / Web Heat)。 */
export function heatStreak(by: Map<string, number>, today: string): number {
  let d = (by.get(today) ?? 0) > 0 ? today : back(today, 1);
  let n = 0;
  for (; (by.get(d) ?? 0) > 0; d = back(d, 1)) n++;
  return n;
}

function backfillNote(h: GithubHeatmap): string {
  const b = h.backfill;
  if (!b) return "";
  if (!b.done) return `正在补全部历史, 还剩 ${b.pending} / ${b.repos} 个仓库`;
  return b.oldest ? `历史已补全, 最早到 ${b.oldest}` : "";
}

/** 热力结果 → 一个热力格节点: 标题行是范围与合计, 说明一行是事实 (本周, 连续, 最高一天, 亮了几天) 与回填进度, 高亮今天; 一次都没有时不出。 */
export function heatNodes(h: GithubHeatmap, today: string): ViewNode[] {
  const days = h.days;
  const total = days.reduce((n, d) => n + d.commits, 0);
  if (!days.length || total === 0) return [];
  const by = new Map(days.map((d) => [d.date, d.commits]));
  const monday = back(today, (new Date(`${today}T00:00:00Z`).getUTCDay() + WEEK - 1) % WEEK);
  const week = days.filter((d) => d.date >= monday && d.date <= today).reduce((n, d) => n + d.commits, 0);
  const streak = heatStreak(by, today);
  const best = days.reduce((a, b) => (b.commits > a.commits ? b : a), days[0]!);
  const active = days.filter((d) => d.commits > 0).length;
  const facts = [`本周 ${week} 次`, streak ? `连续 ${streak} 天` : "", `最高 ${best.date.slice(MONTH_AT)} · ${best.commits} 次`, `亮了 ${active} 天`].filter(Boolean).join(" · ");
  const note = [facts, backfillNote(h)].filter(Boolean).join("; ");
  return [ui.heat(days[0]!.date, days.map((d) => d.commits), { title: "提交热力", value: `近 ${days.length} 天 ${total} 次`, unit: "次提交", note, focus: days.findIndex((d) => d.date === today) })];
}

export async function readHeat(svc: GithubService, uid: string, tz: string, now = Date.now()): Promise<ViewNode[]> {
  return heatNodes((await svc.of(uid).heatmap(tz, now)).map, dateIn(now, tz));
}

/** 同步或每日刷新跑完一个账号: 热力可能变了, 推 pdata_sync 叫开着的界面重取 (不轮询)。 */
export function heatChanged(core: Core, uid: string): void {
  pushPData(core, uid, GITHUB_PLUGIN, HEAT_COLL, Date.now());
}
