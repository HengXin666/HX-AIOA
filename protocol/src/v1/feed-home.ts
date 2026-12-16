// 首屏编排 (切点 ui.feed.home 的 core:, #732 #731 方向 A): 打断卡置顶, 强关联按主人的事分组, 其余进 "顺便看看"
// 两端照同一份样例 protocol/fixtures/feed/home.json 的 expect 核对 (服务端单测, 安卓 FeedHomeTest)
import { feedShape, type FeedItem, type FeedVerdict } from "./feed";
import { feedRelStrength, type FeedHead, type FeedRelKind } from "./feed-rel";
import type { ViewTone } from "./plugin-view";

/** 分组要用到的字段; ts 是推送到达的时刻 (和 "上次打开" 比)。 */
export type FeedHomeEntry = Pick<FeedItem, "title" | "verdict" | "rel" | "attention" | "series" | "detail"> & { key: string; ts: number };
export type FeedHomeGroup<T> = {
  goal: string;
  kind: FeedRelKind;
  items: T[];
  fresh: number;
  /** 组里语气最重的判词, 一样重取最新的 */
  verdict?: FeedVerdict;
  /** 最新一条的标题 */
  latest: string;
  /** 父 Agent 的一句结论 (feed.heads), 有则组头用它 */
  note?: string;
};
export type FeedHome<T> = { since: number; total: number; fresh: number; interrupts: T[]; groups: FeedHomeGroup<T>[]; aside: T[] };
export type FeedHomeOpts = { since: number; heads?: ReadonlyMap<string, string>; relWrong?: (key: string) => boolean };

// 判词语气的轻重: 组头取最重的那个
const TONE_RANK: Record<ViewTone, number> = { danger: 5, warning: 4, success: 3, primary: 2, default: 1, muted: 0 };
const rank = (v: FeedVerdict): number => TONE_RANK[v.tone ?? "default"];

/** 一批推送里父 Agent 的结论 → 每件事一句; heads 按新到旧给, 同一件事取最先遇到的 (最新)。 */
export function feedHeadsOf(batches: readonly (readonly FeedHead[] | undefined)[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const hs of batches) for (const h of hs ?? []) if (!out.has(h.goal)) out.set(h.goal, h.text);
  return out;
}

function groupOf<T extends FeedHomeEntry>(goal: string, kind: FeedRelKind, items: T[], since: number, note?: string): FeedHomeGroup<T> {
  let latest = items[0]!;
  let verdict: FeedVerdict | undefined;
  for (const it of items) {
    if (it.ts > latest.ts) latest = it;
    if (it.verdict && (!verdict || rank(it.verdict) > rank(verdict))) verdict = it.verdict;
  }
  const g: FeedHomeGroup<T> = { goal, kind, items, fresh: items.filter((it) => it.ts > since).length, latest: latest.title };
  if (verdict) g.verdict = verdict;
  if (note) g.note = note;
  return g;
}

/**
 * items 按新到旧给 (两端信息流的顺序), 组内保持这个顺序。
 * 打断卡 (feedShape = interrupt) 置顶不进组; 强关联且我没标 "关联错了" 的按 (kind, goal) 分组; 其余 (弱, 无关联, 关联错了) 进 aside。
 * 组按新条数多的在前, 一样多时最近更新的在前, 再按名字; 一条强关联都没有时 groups 为空, 界面退回平铺。
 */
export function feedHome<T extends FeedHomeEntry>(items: readonly T[], o: FeedHomeOpts): FeedHome<T> {
  const interrupts: T[] = [];
  const aside: T[] = [];
  const by = new Map<string, { goal: string; kind: FeedRelKind; items: T[] }>();
  for (const it of items) {
    if (feedShape(it) === "interrupt") interrupts.push(it);
    else if (it.rel && feedRelStrength(it.rel) === "strong" && !o.relWrong?.(it.key)) {
      const id = `${it.rel.kind}:${it.rel.goal}`;
      const g = by.get(id) ?? { goal: it.rel.goal, kind: it.rel.kind, items: [] };
      g.items.push(it);
      by.set(id, g);
    } else aside.push(it);
  }
  const newest = (g: FeedHomeGroup<T>) => Math.max(...g.items.map((it) => it.ts));
  const groups = [...by.values()]
    .map((g) => groupOf(g.goal, g.kind, g.items, o.since, o.heads?.get(g.goal)))
    .sort((a, b) => b.fresh - a.fresh || newest(b) - newest(a) || a.goal.localeCompare(b.goal));
  return { since: o.since, total: items.length, fresh: items.filter((it) => it.ts > o.since).length, interrupts, groups, aside };
}

/** 组头那一句: 父 Agent 的结论, 没有就是规则句 "新 2 条 · 判词 值得看 · 最新 标题"。 */
export function feedHomeLine(g: Pick<FeedHomeGroup<unknown>, "fresh" | "verdict" | "latest" | "note">): string {
  if (g.note) return g.note;
  return [g.fresh > 0 ? `新 ${g.fresh} 条` : null, g.verdict ? `判词 ${g.verdict.text}` : null, `最新 ${g.latest}`].filter(Boolean).join(" · ");
}

/** 顶上一行的前半: 有 "上次打开" 时 "上次打开 <stamp> 之后新增 N 条", 第一次打开 "共 N 条"; stamp 由各端按本机时区排好。 */
export function feedHomeSince(h: Pick<FeedHome<unknown>, "since" | "fresh" | "total">, stamp: string): string {
  return h.since > 0 ? `上次打开 ${stamp} 之后新增 ${h.fresh} 条` : `共 ${h.total} 条`;
}

/** 顶上一行的后半: 要你处理, 挂在你的事上, 顺便; 没有分组时只写要你处理。 */
export function feedHomeCounts(h: Pick<FeedHome<unknown>, "interrupts" | "groups" | "aside">): string[] {
  const out = h.interrupts.length ? [`要你处理 ${h.interrupts.length}`] : [];
  if (!h.groups.length) return out;
  return [...out, `挂在你的事上 ${h.groups.reduce((n, g) => n + g.items.length, 0)}`, `顺便 ${h.aside.length}`];
}

export const FEED_ASIDE_TITLE = "顺便看看";
export const feedAsideSub = (n: number): string => `和你的事没挂上, ${n} 条`;
/** 顺便看看收起时露几条标题。 */
export const FEED_ASIDE_PEEK = 3;
