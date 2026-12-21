import type { BgmDay, BgmSubject, ViewNode, ViewPoster } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { PAGE_MAX, QUERY_MAX } from "./constants";
import { detailAction } from "./detail";
import type { BgmService } from "./service";

// 搜索与每日放送 (#932): 公开只读, 未连接也能用; 卡片与在看墙同一种海报
export const BROWSE_CALL = { search: "search", calendar: "calendar" } as const;
const DAY = ["一", "二", "三", "四", "五", "六", "日"];
const CN_OFFSET = 8 * 3_600_000;

/** bgm 的放送日按东八区算: 1 周一 .. 7 周日。 */
export const weekdayCn = (now: number) => new Date(now + CN_OFFSET).getUTCDay() || 7;

const failText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 没有收藏关系的条目 (搜索结果, 放送表): 封面, 中文名, 次行评分 (没有写放送日), 点开看详情 (#939)。 */
export function subjectPoster(s: BgmSubject, today?: ReadonlySet<number>): ViewPoster {
  const p: ViewPoster = { id: String(s.id), title: s.nameCn || s.name || `#${s.id}` };
  if (s.cover) p.cover = s.cover;
  const sub = s.score ? `★ ${s.score.toFixed(1)}` : s.date;
  if (sub) p.sub = sub;
  if (today?.has(s.id)) p.badge = ui.badge("今日更新", "primary");
  p.action = detailAction(s.id);
  return p;
}

/** 搜索框置顶: 输入停顿后自动搜 (客户端对自动提交的文字字段防抖), q 是当前搜索词。 */
function searchForm(q: string): ViewNode {
  return ui.form("search", [{ name: "q", label: "搜番", type: "text", value: q, placeholder: "番名, 中文或日文都行" }], [ui.action(BROWSE_CALL.search, "搜索")], true);
}

export function cleanQuery(v: unknown): string {
  return (typeof v === "string" ? v : "").trim().slice(0, QUERY_MAX);
}

/** 搜索框与结果; 没有搜索词只给搜索框。 */
export async function searchNodes(svc: BgmService, q: string): Promise<ViewNode[]> {
  if (!q) return [searchForm(q)];
  try {
    const r = await svc.search(q, PAGE_MAX, 0);
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次的搜索结果。${r.error ?? ""}`, { action: ui.action(BROWSE_CALL.search, "重试", { args: { q } }) })] : [];
    const wall = ui.posters(r.data.items.map((s) => subjectPoster(s)), `没找到和 "${q}" 相关的动画, 换个叫法试试。`);
    return [searchForm(q), ...head, ui.group(`搜索 "${q}"`, [wall], { count: `${r.data.total} 部` })];
  } catch (e) {
    return [searchForm(q), ui.banner("danger", `搜索失败: ${failText(e)}`, { title: "bgm.tv 出错", action: ui.action(BROWSE_CALL.search, "重试", { args: { q } }) })];
  }
}

/** 一周 7 页, 从今天排起; 每页是那天放送的海报墙。 */
function weekTabs(days: BgmDay[], now: number): ViewNode {
  const today = weekdayCn(now);
  const order = Array.from({ length: 7 }, (_, i) => ((today - 1 + i) % 7) + 1);
  return ui.tabs(
    order.map((w) => {
      const items = days.find((d) => d.weekday === w)?.items ?? [];
      return ui.tab(`d${w}`, w === today ? "今天" : `周${DAY[w - 1]}`, [ui.posters(items.map((s) => subjectPoster(s)), "这天没有新番放送。")], String(items.length));
    }),
  );
}

/** 每日放送: 读 calendar 缓存 (6 小时), 按星期分页, 今天在最前。 */
export async function calendarNodes(svc: BgmService, now: number): Promise<ViewNode[]> {
  try {
    const r = await svc.calendar();
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次的放送表。${r.error ?? ""}`, { action: ui.action(BROWSE_CALL.calendar, "重试") })] : [];
    return [...head, ui.group("每日放送", [weekTabs(r.data, now)])];
  } catch (e) {
    return [ui.banner("danger", `读不到每日放送: ${failText(e)}`, { title: "bgm.tv 出错", action: ui.action(BROWSE_CALL.calendar, "重试") })];
  }
}
