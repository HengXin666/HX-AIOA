import { mine, type PluginItem } from "../../../core/plugins";
import { facetsOf } from "./filter";

// 插件页左列表 (切点 ui.plugins.list, W6): 两个页签 已安装 / 发现, 页签里按状态分组, 行尾开关能不能拨; 纯函数, 自测 list-model.check.ts
// 入参: 市场列表, 页签, 身份 (owner), 本次会话里拨过开关的插件 (sticky); 结果: 分组与每组的行; core: 实现就是本文件
export const MARKET_TABS = { installed: "已安装", discover: "发现" } as const;
export type MarketTab = keyof typeof MARKET_TABS;

export type ListGroupKey = "dev" | "on" | "off" | "ready" | "pending";
export const GROUP_TITLES: Record<ListGroupKey, string> = { dev: "开发中", on: "已启用", off: "已停用", ready: "可启用", pending: "待管理员放行" };
export type ListGroup = { key: ListGroupKey; title: string; items: PluginItem[] };

/** 开发插件 (自己的或别人的) 永远在已安装里, 排最前 */
const isDev = (p: PluginItem) => Boolean(p.dev || p.foreign || p.allowed?.dev);

/**
 * 归哪个页签: 装了 / 启用了 / 开发中的在 已安装; 本次会话里拨过开关的也留在 已安装 (停用后落到 已停用, 不会跳去 发现 让人找不到撤销)。
 */
export function tabOf(p: PluginItem, sticky: ReadonlySet<string>): MarketTab {
  return mine(p) || isDev(p) || sticky.has(p.id) ? "installed" : "discover";
}

function groupKey(p: PluginItem, tab: MarketTab): ListGroupKey {
  if (tab === "installed") return isDev(p) ? "dev" : mine(p) ? "on" : "off";
  return p.allowed ? "ready" : "pending";
}

const ORDER: Record<MarketTab, ListGroupKey[]> = { installed: ["dev", "on", "off"], discover: ["ready", "pending"] };

/** 一个页签的分组 (空组不出), 组内保持市场顺序 */
export function groupsOf(items: readonly PluginItem[], tab: MarketTab, sticky: ReadonlySet<string>): ListGroup[] {
  const mineTab = items.filter((p) => tabOf(p, sticky) === tab);
  return ORDER[tab].map((key) => ({ key, title: GROUP_TITLES[key], items: mineTab.filter((p) => groupKey(p, tab) === key) })).filter((g) => g.items.length > 0);
}

/** 每个页签有几个 (页签上的计数) */
export function tabCounts(items: readonly PluginItem[], sticky: ReadonlySet<string>): Record<MarketTab, number> {
  const out: Record<MarketTab, number> = { installed: 0, discover: 0 };
  for (const p of items) out[tabOf(p, sticky)] += 1;
  return out;
}

/**
 * 行尾开关能不能拨: 与右键菜单 "在我的账号启用" 同一条件 (#167): 已放行或已装, 不是开发插件;
 * 带 Agent 的插件对主人是 "安装" 不是开关 (装好的在详情里管), 子号与无 Agent 的插件才是开关。
 */
export function canToggle(p: PluginItem, owner: boolean, agent = facetsOf(p).agent): boolean {
  const usable = !p.foreign && Boolean(p.allowed || p.installed);
  return usable && !p.allowed?.dev && (!agent || !owner);
}

/** 开关当前态: 无安装记录的插件看 enabled */
export const isOn = (p: PluginItem) => mine(p);

/** 默认选中: 当前页签第一组第一项; 已选的还在这个页签里就不动 */
export function pickIn(groups: readonly ListGroup[], current: string | null): string | null {
  const all = groups.flatMap((g) => g.items);
  if (current && all.some((p) => p.id === current)) return current;
  return all[0]?.id ?? null;
}

/** 拨了开关后的提示与撤销: 文字, 撤销要拨回去的值 */
export function toggleToast(name: string, on: boolean): { text: string; undoTo: boolean } {
  return { text: `${on ? "已启用" : "已停用"} ${name}`, undoTo: !on };
}

/** 本地把开关结果套到列表上 (乐观), 服务端推 plugin_update 后再整份重拉 */
export function withEnabled(items: readonly PluginItem[], id: string, on: boolean): PluginItem[] {
  return items.map((p) => {
    if (p.id !== id) return p;
    const { enabled: _drop, ...rest } = p;
    return on ? { ...rest, enabled: true as const } : rest;
  });
}
