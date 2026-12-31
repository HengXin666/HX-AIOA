import { CLIENT_ANY, PLUGIN_CATEGORIES, facetHas, isClientKind, pluginMatches, pluginFacets } from "@hx-aioa/protocol";
import { mine, outdated, pending, type PluginItem } from "../../../core/plugins";
import { isThemePlugin } from "./theme-market";

// 市场首页的本地筛选 (#203, 对照安卓 PluginFilter.kt): 列表一次拉全, 按搜索词, 分类, 平台, 特性, 状态过滤
export const FEATS = { agent: "需要 Agent", server: "带服务端", external: "连接外部服务" } as const;
export type Feat = keyof typeof FEATS;
export const STATES = { mine: "已启用", update: "有新版", pending: "待放行" } as const;
export type MarketState = keyof typeof STATES;
// 后两个只有管理员关心 (放行是管理员的事)
export const ADMIN_STATES: readonly MarketState[] = ["update", "pending"];

// theme: 只看主题插件 (W3, 列表换成迷你窗口卡片)
export type MarketFilter = { q: string; cat: string | null; plats: string[]; feats: Feat[]; state: MarketState | null; theme: boolean };
// 平台默认 全部: 默认只看 Web 会藏掉只支持安卓的插件
export const EMPTY_FILTER: MarketFilter = { q: "", cat: null, plats: [], feats: [], state: null, theme: false };

/** 分面: 服务端给了就用; 开发插件与旧服务端没给时按条目里的端字段推 */
export const facetsOf = (p: PluginItem) => p.facets ?? pluginFacets({ clients: p.clients });

function stateOk(p: PluginItem, s: MarketState | null): boolean {
  if (!s) return true;
  if (s === "mine") return mine(p);
  if (s === "update") return Boolean(p.allowed) && (pending(p) || outdated(p));
  return !p.allowed && !p.dev;
}

export function filterPlugins(list: PluginItem[], f: MarketFilter): PluginItem[] {
  return list.filter((p) => {
    const fc = facetsOf(p);
    if (!pluginMatches(p, f.q)) return false;
    if (f.theme && !isThemePlugin(p)) return false;
    if (f.cat && !(p.category ?? []).includes(f.cat as never)) return false;
    // 多选平台: 支持其中任意一个端即可; "*" (无界面) 的插件哪个端都算
    if (f.plats.length && !f.plats.some((k) => (isClientKind(k) ? facetHas(fc, k) : fc.platforms.includes(CLIENT_ANY)))) return false;
    if (f.feats.includes("agent") && !fc.agent) return false;
    if (f.feats.includes("server") && !fc.server) return false;
    if (f.feats.includes("external") && !fc.external.length) return false;
    return stateOk(p, f.state);
  });
}

/** 每个分类下有几个 (按除分类外的其它条件), 给 chip 计数 */
export function categoryCounts(list: PluginItem[], f: MarketFilter): Record<string, number> {
  const rest = filterPlugins(list, { ...f, cat: null });
  return Object.fromEntries(PLUGIN_CATEGORIES.map((c) => [c, rest.filter((p) => (p.category ?? []).includes(c)).length]));
}
