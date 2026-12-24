import type { PluginView, ViewAction, ViewCell, ViewNode, ViewRefresh, ViewRow, ViewTreeNode } from "@hx-aioa/protocol";
import { ui } from "./view";

// 整页模板 (#214): Agent 与作者照着填数据, 排法与主应用一致 (提示条在最上, 一排数字, 主动作, 列表; 次要信息折叠在最后)。
// 每个模板只是 ui.* 的组合, 结果照常过 expectView。
type Common = { banners?: ViewNode[]; stats?: ViewCell[]; primary?: ViewAction[]; status?: ViewNode[]; refresh?: ViewRefresh };

const head = (o: Common): ViewNode[] => [...(o.banners ?? []), ...(o.stats?.length ? [ui.stats(o.stats)] : []), ...(o.primary?.length ? [ui.actions(o.primary)] : [])];
const tail = (o: Common & { statusTitle?: string; statusSummary?: string }): ViewNode[] => (o.status?.length ? [ui.section(o.statusTitle ?? "状态", o.status, { fold: true, ...(o.statusSummary ? { summary: o.statusSummary } : {}) })] : []);

export const recipes = {
  /** 列表页: 提示条, 一排数字, 主动作, 列表, 折叠的状态段。 */
  listPage: (o: Common & { rows: ViewRow[]; empty: string; statusTitle?: string; statusSummary?: string }): PluginView =>
    ui.view([...head(o), ui.list(o.rows, o.empty), ...tail(o)], o.refresh ? { refresh: o.refresh } : {}),
  /** 分组看板: 同上, 主体是分组树。 */
  board: (o: Common & { groups: ViewTreeNode[]; empty: string; statusTitle?: string; statusSummary?: string }): PluginView =>
    ui.view([...head(o), ui.tree(o.groups, o.empty), ...tail(o)], o.refresh ? { refresh: o.refresh } : {}),
  /** 状态段 (plugin.detail 插槽): 账号, 额度, 授权; 有问题先给提示条。 */
  status: (o: { banners?: ViewNode[]; facts: ViewCell[]; actions?: ViewAction[] }): PluginView =>
    ui.view([...(o.banners ?? []), ui.kv(o.facts), ...(o.actions?.length ? [ui.actions(o.actions)] : [])]),
  /** 总览卡片 (overview.card 插槽): 一排数字加至多 5 行; data: 数据变了推送重取 (首选), everySec 要清单声明 budget.viewPoll 才生效, 不快于 60 秒。 */
  glance: (o: { stats?: ViewCell[]; rows?: ViewRow[]; empty: string; data?: boolean; everySec?: number }): PluginView => {
    const refresh: ViewRefresh = { ...(o.data ? { data: true } : {}), ...(o.everySec ? { everySec: Math.max(60, o.everySec) } : {}) };
    return ui.view([...(o.stats?.length ? [ui.stats(o.stats)] : []), ...(o.rows ? [ui.list(o.rows.slice(0, 5), o.empty)] : [ui.empty(o.empty)])], Object.keys(refresh).length ? { refresh } : {});
  },
};
