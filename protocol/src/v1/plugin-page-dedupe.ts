import { ITEM_PLUGIN_VIEW } from "./plugin-view";

// 一个界面只占一个入口 (#218): 挂到 app.page 的界面不再落成插件空间的面板,
// 否则侧栏 (Web) 与插件页 (安卓) 会把同一个界面列两次, 两份都能点动作。
// 宿主落成空间时按这里过滤 (旧清单也生效), 市场 CI 对新改的清单直接报错。
const PAGE_SLOT = "app.page";

type WidgetLike = { id: string; panel?: { items: { type: string; props?: Record<string, unknown> }[] } };
type ManifestLike = { contributes?: { widgets?: readonly WidgetLike[]; mounts?: readonly unknown[] } };

/** 挂在 app.page 上的界面 id。 */
export function pagedViews(m: ManifestLike): Set<string> {
  const out = new Set<string>();
  for (const x of m.contributes?.mounts ?? []) {
    const mt = x as { slot?: unknown; view?: unknown };
    if (mt.slot === PAGE_SLOT && typeof mt.view === "string") out.add(mt.view);
  }
  return out;
}

/** 面板里的界面都已经挂了 app.page (面板只是同一页的第二个入口)。 */
function pageOnly(w: WidgetLike, paged: Set<string>): boolean {
  const items = w.panel?.items ?? [];
  return items.length > 0 && items.every((it) => it.type === ITEM_PLUGIN_VIEW && paged.has(String(it.props?.view)));
}

/** 还要落成插件空间的面板: 有 panel, 且不是只放已挂 app.page 的界面。 */
export function spaceWidgets<W extends WidgetLike>(m: { contributes?: { widgets?: readonly W[]; mounts?: readonly unknown[] } }): W[] {
  const paged = pagedViews(m);
  return (m.contributes?.widgets ?? []).filter((w) => w.panel && !pageOnly(w, paged));
}

/** 市场 CI: 新改的清单同一个界面既做面板又挂 app.page 时报错; 没有返回 null。 */
export function pageDupError(m: ManifestLike): string | null {
  const paged = pagedViews(m);
  const dup = (m.contributes?.widgets ?? []).find((w) => w.panel && pageOnly(w, paged));
  return dup ? `widgets/${dup.id}: 面板里的界面已经挂在 app.page, 同一个界面会出现两个入口; 去掉这个面板 (#218)` : null;
}
