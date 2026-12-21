import type { ViewArgs } from "../plugins/sdk/types";

// 搜索筛选 (#969): 类型 (bgm 公共标签), 年份 (放送日区间), 标签, 排序; 不合法的值当作不限
export const KINDS = ["TV", "剧场版", "OVA", "WEB"] as const;
export const SORTS = { match: "匹配度", score: "评分", heat: "热度", rank: "排名" } as const;
export type SearchSort = keyof typeof SORTS;
export type SearchFilter = { kind: string; year: number; tags: string[]; sort: SearchSort };
export const YEAR_MIN = 1990;
export const TAG_MAX = 3;
const TAG_LEN = 20;
const TAG_SPLIT = /[\s,，、]+/;
const CN_OFFSET = 8 * 3_600_000;

export const NO_FILTER: SearchFilter = { kind: "", year: 0, tags: [], sort: "match" };
/** 今年 (东八区, 与 bgm 的放送日同一个时区)。 */
export const thisYear = (now: number) => new Date(now + CN_OFFSET).getUTCFullYear();

/** 表单值或动作参数解析成筛选。 */
export function filterOf(args: ViewArgs, now: number): SearchFilter {
  const kind = (KINDS as readonly unknown[]).includes(args.kind) ? String(args.kind) : "";
  const y = Number(args.year);
  const year = Number.isInteger(y) && y >= YEAR_MIN && y <= thisYear(now) + 1 ? y : 0;
  const tags = [...new Set(String(args.tags ?? "").split(TAG_SPLIT).filter((t) => t && t.length <= TAG_LEN))].slice(0, TAG_MAX);
  const sort = typeof args.sort === "string" && args.sort in SORTS ? (args.sort as SearchSort) : "match";
  return { kind, year, tags, sort };
}

export const isFiltered = (f: SearchFilter) => Boolean(f.kind || f.year || f.tags.length || f.sort !== "match");

/** 缓存键里的筛选部分; 不限时为空, 与 #932 的键一致。 */
export const filterKey = (f: SearchFilter) => (isFiltered(f) ? `${f.kind}|${f.year || ""}|${f.tags.join(",")}|${f.sort}:` : "");

/** 变成 bgm 搜索接口的 filter 增量与 sort (匹配度是 bgm 的默认, 不传)。 */
export function filterBody(f: SearchFilter): { filter: Record<string, string[]>; sort?: string } {
  const filter: Record<string, string[]> = {};
  if (f.kind) filter.meta_tags = [f.kind];
  if (f.year) filter.air_date = [`>=${f.year}-01-01`, `<${f.year + 1}-01-01`];
  if (f.tags.length) filter.tag = f.tags;
  return f.sort === "match" ? { filter } : { filter, sort: f.sort };
}

/** 收起时的一行: "剧场版 · 2024 · 治愈 · 按评分", 没选写 "不限"。 */
export function filterSummary(f: SearchFilter): string {
  const parts = [f.kind, f.year ? String(f.year) : "", ...f.tags, f.sort === "match" ? "" : `按${SORTS[f.sort]}`].filter(Boolean);
  return parts.length ? parts.join(" · ") : "不限";
}

/** 动作参数形态 (都是字符串), 搜索框与重试带上当前筛选; 不限时为空, 参数与 #932 一致。 */
export const filterArgs = (f: SearchFilter): Record<string, string> => (isFiltered(f) ? { kind: f.kind, year: f.year ? String(f.year) : "", tags: f.tags.join(" "), sort: f.sort } : {});
