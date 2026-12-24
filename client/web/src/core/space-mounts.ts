import { HOST_PAGES, isHostPageId, widgetSpaceOf, type MountDecl } from "@hx-aioa/protocol";

// 插件空间整页与页头动作 (#1359, 切点 ui.space.page / ui.space.action): 只认插件自己空间 (widgets:<插件>) 上的挂载, 不认插件 id
type M = Pick<MountDecl, "id" | "slot" | "view" | "host" | "order"> & { plugin: string };
const mine = (spaceId: string, m: M) => widgetSpaceOf(m.plugin) === spaceId;
const fits = (m: M) => (m.host === undefined ? !!m.view : isHostPageId(m.host) && HOST_PAGES[m.host].slot === m.slot);
const byOrder = (a: M, b: M) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id);

/** 这个空间的整页挂载; 没有就照常画面板网格。 */
export function spacePageOf<T extends M>(spaceId: string, mounts: readonly T[]): T | undefined {
  return mounts.filter((m) => m.slot === "space.page" && mine(spaceId, m) && fits(m)).sort(byOrder)[0];
}

/** 这个空间的页头动作, 按 order; 同一原生页只留一个。 */
export function spaceActionsOf<T extends M>(spaceId: string, mounts: readonly T[]): T[] {
  const seen = new Set<string>();
  return mounts
    .filter((m) => m.slot === "space.action" && mine(spaceId, m) && fits(m))
    .sort(byOrder)
    .filter((m) => !m.host || (!seen.has(m.host) && !!seen.add(m.host)));
}
