// 首屏编排 (切点 ui.feed.home 的 core:, #732 #731 方向 A): 打断卡置顶, 强关联按主人的事分组, 其余进 "关系不大的"; 顶上概览各格只算新到的, 加起来等于 "新增 N 条"
// 两端照同一份样例 protocol/fixtures/feed/home.json 的 expect 核对 (服务端单测, 安卓 FeedHomeTest)
import { feedShape, type FeedItem, type FeedVerdict } from "./feed";
import { feedRelStrength, type FeedHead, type FeedRelKind } from "./feed-rel";
import type { ViewTone } from "./plugin-view";

/** 分组要用到的字段; ts 是推送到达的时刻 (和 "上次打开" 比)。 */
export type FeedHomeEntry = Pick<FeedItem, "title" | "verdict" | "rel" | "attention" | "series" | "detail"> & { key: string; ts: number };
/** 组里的一格: 一张卡, 或这次打开里刚标了关联错了的一条留下的占位 ("已移到关系不大的 · 撤销")。 */
export type FeedHomeSlot<T> = { it: T; moved: boolean };
export type FeedHomeGroup<T> = {
  /** kind:goal, 概览跳转与折叠用 */
  id: string;
  goal: string;
  kind: FeedRelKind;
  /** 还挂在这件事上的条目, 新到旧 */
  items: T[];
  /** items 加刚移走的占位, 按原顺序 */
  slots: FeedHomeSlot<T>[];
  fresh: number;
  /** 组里语气最重的判词, 一样重取最新的 */
  verdict?: FeedVerdict;
  /** 最新一条的标题 */
  latest: string;
  /** 父 Agent 的一句结论 (feed.heads), 有则组头用它 */
  note?: string;
};
export type FeedHome<T> = { since: number; total: number; fresh: number; interrupts: T[]; groups: FeedHomeGroup<T>[]; aside: T[] };
/** relWrong: 我标了关联错了; moved: 这次打开里刚标的 (进 aside, 原组留一格可撤销的占位)。 */
export type FeedHomeOpts = { since: number; heads?: ReadonlyMap<string, string>; relWrong?: (key: string) => boolean; moved?: (key: string) => boolean };

// 判词语气的轻重: 组头取最重的那个
const TONE_RANK: Record<ViewTone, number> = { danger: 5, warning: 4, success: 3, primary: 2, default: 1, muted: 0 };
const rank = (v: FeedVerdict): number => TONE_RANK[v.tone ?? "default"];

/** 一批推送里父 Agent 的结论 → 每件事一句; heads 按新到旧给, 同一件事取最先遇到的 (最新)。 */
export function feedHeadsOf(batches: readonly (readonly FeedHead[] | undefined)[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const hs of batches) for (const h of hs ?? []) if (!out.has(h.goal)) out.set(h.goal, h.text);
  return out;
}

/** 这条算不算 "上次打开之后新到的": 第一次打开 (since = 0) 不标。 */
export const feedHomeIsNew = (since: number, ts: number): boolean => since > 0 && ts > since;

function groupOf<T extends FeedHomeEntry>(id: string, goal: string, kind: FeedRelKind, slots: FeedHomeSlot<T>[], since: number, note?: string): FeedHomeGroup<T> | null {
  const items = slots.filter((s) => !s.moved).map((s) => s.it);
  if (!items.length) return null;
  let latest = items[0]!;
  let verdict: FeedVerdict | undefined;
  for (const it of items) {
    if (it.ts > latest.ts) latest = it;
    if (it.verdict && (!verdict || rank(it.verdict) > rank(verdict))) verdict = it.verdict;
  }
  const g: FeedHomeGroup<T> = { id, goal, kind, items, slots, fresh: items.filter((it) => it.ts > since).length, latest: latest.title };
  if (verdict) g.verdict = verdict;
  if (note) g.note = note;
  return g;
}

/**
 * items 按新到旧给 (两端信息流的顺序), 组内保持这个顺序。
 * 打断卡 (feedShape = interrupt) 置顶不进组; 强关联且我没标 "关联错了" 的按 (kind, goal) 分组; 其余 (弱, 无关联, 关联错了) 进 aside;
 * 这次打开里刚标关联错了的 (moved) 同样进 aside, 原组按原位置留一格占位, 组里只剩占位时整组不画。
 * 组按新条数多的在前, 一样多时最近更新的在前, 再按名字; 一条强关联都没有时 groups 为空, 界面退回平铺。
 */
export function feedHome<T extends FeedHomeEntry>(items: readonly T[], o: FeedHomeOpts): FeedHome<T> {
  const interrupts: T[] = [];
  const aside: T[] = [];
  const by = new Map<string, { goal: string; kind: FeedRelKind; slots: FeedHomeSlot<T>[] }>();
  for (const it of items) {
    if (feedShape(it) === "interrupt") {
      interrupts.push(it);
      continue;
    }
    const strong = it.rel && feedRelStrength(it.rel) === "strong";
    const wrong = Boolean(o.relWrong?.(it.key));
    if (strong && (!wrong || o.moved?.(it.key))) {
      const id = `${it.rel!.kind}:${it.rel!.goal}`;
      const g = by.get(id) ?? { goal: it.rel!.goal, kind: it.rel!.kind, slots: [] };
      g.slots.push({ it, moved: wrong });
      by.set(id, g);
    }
    if (!strong || wrong) aside.push(it);
  }
  const newest = (g: FeedHomeGroup<T>) => Math.max(...g.items.map((it) => it.ts));
  const groups = [...by.entries()]
    .flatMap(([id, g]) => groupOf(id, g.goal, g.kind, g.slots, o.since, o.heads?.get(g.goal)) ?? [])
    .sort((a, b) => b.fresh - a.fresh || newest(b) - newest(a) || a.goal.localeCompare(b.goal));
  return { since: o.since, total: items.length, fresh: items.filter((it) => it.ts > o.since).length, interrupts, groups, aside };
}

/** 组头那一句: 父 Agent 的结论, 没有就是规则句 "新 2 条 · 判词「值得看」 · 最新 标题"。 */
export function feedHomeLine(g: Pick<FeedHomeGroup<unknown>, "fresh" | "verdict" | "latest" | "note">): string {
  if (g.note) return g.note;
  return [g.fresh > 0 ? `新 ${g.fresh} 条` : null, g.verdict ? `判词「${g.verdict.text}」` : null, `最新 ${g.latest}`].filter(Boolean).join(" · ");
}

export const FEED_ASIDE_TITLE = "关系不大的";
export const feedAsideSub = (n: number): string => `可能相关或没挂上, ${n} 条`;
/** 关系不大的收起时露几条标题。 */
export const FEED_ASIDE_PEEK = 3;
/** 每组默认露几张完整卡, 其余收成标题行 + "还有 N 条"。 */
export const FEED_GROUP_PEEK = 2;
export const feedGroupMore = (n: number): string => `还有 ${n} 条`;
/** 刚标关联错了的条目在原组留下的那一行。 */
export const FEED_MOVED_TEXT = `已移到${FEED_ASIDE_TITLE}`;
export const FEED_INTERRUPT_TITLE = "要你处理";
export const FEED_FLAT_REST = "其他";

/** 组里露哪几格: open 时全部; 否则前 FEED_GROUP_PEEK 张卡 (占位都留在原处), rest 是收成标题行的。 */
export function feedGroupPeek<T>(g: Pick<FeedHomeGroup<T>, "slots">, open: boolean): { shown: FeedHomeSlot<T>[]; rest: T[] } {
  if (open) return { shown: g.slots, rest: [] };
  const shown: FeedHomeSlot<T>[] = [];
  const rest: T[] = [];
  let n = 0;
  for (const s of g.slots) {
    if (s.moved) shown.push(s);
    else if (n++ < FEED_GROUP_PEEK) shown.push(s);
    else rest.push(s.it);
  }
  return { shown, rest };
}

/** 概览的一格: 要你处理, 每件事, 关系不大的 (平铺时 要你处理 + 其他); fresh 是新到的条数, 各格加起来等于顶上的总数。 */
export type FeedHomeChip = { id: string; label: string; fresh: number; total: number };
export const FEED_CHIP_INTERRUPTS = "interrupts";
export const FEED_CHIP_ASIDE = "aside";

export function feedHomeOverview<T extends FeedHomeEntry>(h: FeedHome<T>): FeedHomeChip[] {
  const n = (xs: readonly T[]) => xs.filter((it) => it.ts > h.since).length;
  const out: FeedHomeChip[] = h.interrupts.length ? [{ id: FEED_CHIP_INTERRUPTS, label: FEED_INTERRUPT_TITLE, fresh: n(h.interrupts), total: h.interrupts.length }] : [];
  if (!h.groups.length) return out.length && h.aside.length ? [...out, { id: FEED_CHIP_ASIDE, label: FEED_FLAT_REST, fresh: n(h.aside), total: h.aside.length }] : out;
  for (const g of h.groups) out.push({ id: g.id, label: g.goal, fresh: g.fresh, total: g.items.length });
  if (h.aside.length) out.push({ id: FEED_CHIP_ASIDE, label: FEED_ASIDE_TITLE, fresh: n(h.aside), total: h.aside.length });
  return out;
}

/** 概览一格的字: 有新的写 "名字 N", 没有新的只写名字 (这样各格的数加起来就是 "新增 N 条")。 */
export const feedHomeChipText = (c: FeedHomeChip): string => (c.fresh > 0 ? `${c.label} ${c.fresh}` : c.label);

/** 顶上一行的前半: "上次打开 <stamp> 之后新增 N 条", 没有新的 "之后没有新的, 共 N 条", 第一次打开 "共 N 条"; 后面跟着概览时加冒号。stamp 由各端按本机时区排好。 */
export function feedHomeSince<T extends FeedHomeEntry>(h: FeedHome<T>, stamp: string): string {
  const colon = feedHomeOverview(h).some((c) => c.fresh > 0) ? "：" : "";
  if (h.since <= 0) return `共 ${h.total} 条${colon}`;
  return h.fresh > 0 ? `上次打开 ${stamp} 之后新增 ${h.fresh} 条${colon}` : `上次打开 ${stamp} 之后没有新的, 共 ${h.total} 条`;
}
