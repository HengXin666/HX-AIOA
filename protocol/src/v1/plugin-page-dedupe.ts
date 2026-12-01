import { ITEM_PLUGIN_VIEW } from "./plugin-view";

// 一个界面只占一个入口 (#218): 同一个界面在侧栏 (Web) 与插件页 (安卓) 只能出现一次, 否则两份都能点动作, 其中一份可能是旧的。
// 入口有两类: 插槽挂载 (contributes.mounts) 与插件空间面板里的 plugin_view (contributes.widgets)。
// 两道防线: 宿主落成空间与列插槽时按这里去重 (旧清单, 开发安装, 第三方源都生效); checkManifest 对任何来源的清单报错。
const PAGE_SLOT = "app.page";

type ItemLike = { id: string; type: string; props?: Record<string, unknown> };
type WidgetLike = { id: string; panel?: { items: ItemLike[] } };
type ManifestLike = { contributes?: { widgets?: readonly WidgetLike[]; mounts?: readonly unknown[] } };
type MountLike = { id?: unknown; slot?: unknown; view?: unknown };

const mountsOf = (m: ManifestLike): MountLike[] => (m.contributes?.mounts ?? []) as MountLike[];
const viewOf = (it: ItemLike): string | null => (it.type === ITEM_PLUGIN_VIEW && typeof it.props?.view === "string" ? it.props.view : null);

/** 挂在 app.page 上的界面 id。 */
export function pagedViews(m: ManifestLike): Set<string> {
  return new Set(mountsOf(m).flatMap((x) => (x.slot === PAGE_SLOT && typeof x.view === "string" ? [x.view] : [])));
}

/**
 * 还要落成插件空间的面板, 已去重: 去掉已挂 app.page 的界面, 去掉前面面板已经放过的界面;
 * 面板去完没有组件就整块不要。返回的是新对象, 不改清单。
 */
export function spaceWidgets<W extends WidgetLike>(m: { contributes?: { widgets?: readonly W[]; mounts?: readonly unknown[] } }): W[] {
  const seen = pagedViews(m);
  const out: W[] = [];
  for (const w of m.contributes?.widgets ?? []) {
    if (!w.panel) continue;
    const items = w.panel.items.filter((it) => {
      const v = viewOf(it);
      if (v === null) return true;
      if (seen.has(v)) return false;
      seen.add(v);
      return true;
    });
    if (items.length) out.push({ ...w, panel: { ...w.panel, items } });
  }
  return out;
}

/** 同一插槽里同一个界面只留第一项 (按给的顺序)。 */
export function uniqueMounts<T extends { plugin: string; view: string }>(list: readonly T[]): T[] {
  const seen = new Set<string>();
  return list.filter((m) => {
    const k = `${m.plugin}\n${m.view}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** 清单里同一个界面有两个入口时的错误; 没有返回 null。 */
export function entryDupError(m: ManifestLike): string | null {
  const at = new Map<string, string>();
  for (const x of mountsOf(m)) {
    if (typeof x.slot !== "string" || typeof x.view !== "string") continue;
    const k = `${x.slot}\n${x.view}`;
    if (at.has(k)) return `mounts/${String(x.id)}: 界面 ${x.view} 已经由 mounts/${at.get(k)} 挂在 ${x.slot}, 同一个界面在一个插槽只挂一次 (#218)`;
    at.set(k, String(x.id));
  }
  const paged = pagedViews(m);
  const inPanel = new Map<string, string>();
  for (const w of m.contributes?.widgets ?? []) {
    for (const it of w.panel?.items ?? []) {
      const v = viewOf(it);
      if (v === null) continue;
      if (paged.has(v)) return `widgets/${w.id}: 界面 ${v} 已经挂在 app.page, 面板里再放一次会出现两个入口; 去掉这个组件 (#218)`;
      if (inPanel.has(v)) return `widgets/${w.id}: 界面 ${v} 已经放在 widgets/${inPanel.get(v)}, 同一个界面只放一处 (#218)`;
      inPanel.set(v, w.id);
    }
  }
  return null;
}
