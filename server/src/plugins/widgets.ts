import type { Panel, Space } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { RESERVED_SPACE_PREFIX } from "../spaces";
import { PLUGIN_ORIGIN, pushSpace } from "./client";

export const widgetSpaceId = (id: string) => `${RESERVED_SPACE_PREFIX}${id}`;
// 每个 Hub 实例补一次存量 (升级前已启用的插件), 之后只在插件变化时同步
const warmed = new WeakSet<Core>();

/**
 * widgets 扩展点 (#176): 插件静态声明的面板, 主人启用后落成它自己的插件空间 (widgets:<插件 id>),
 * 停用或撤销时拆掉。插件界面只进插件空间, 不进总览; 落成普通空间后两端的工作台渲染, 显示状态, 推送都现成可用。
 */
export async function syncWidgets(core: Core, id: string): Promise<void> {
  const sid = widgetSpaceId(id);
  const row = core.kernel.get(id);
  const on = core.kernel.isEnabled(core.users.ownerId(), id);
  const list = on ? (row?.manifest.contributes?.widgets ?? []).filter((w) => w.panel) : [];
  if (!row || !list.length) {
    if (await core.spaces.remove(sid)) core.sockets.toV1Clients({ t: "space_update", id: sid, deleted: true });
    return;
  }
  const panels: Panel[] = list.map((w, i) => ({
    ...w.panel!,
    id: w.id,
    title: w.panel!.title || w.title || w.id,
    items: w.panel!.items.map((it) => ({ ...it, id: `w${i}.${it.id}` })),
    ...(w.clients ? { clients: w.clients } : {}),
  }));
  const space: Space = { id: sid, title: row.manifest.group?.title ?? row.meta.name, ...(row.manifest.icon ? { icon: row.manifest.icon } : {}), tab: "none", panels };
  const r = await core.spaces.put(space, PLUGIN_ORIGIN + id);
  if ("errors" in r) console.error(`插件 ${id} 的组件落成空间失败:`, r.errors.join("; "));
  else pushSpace(core, r.space);
}

/** 列空间前补齐存量: 已启用却还没落成的组件空间 (只跑一次)。 */
export async function warmWidgets(core: Core): Promise<void> {
  if (warmed.has(core)) return;
  warmed.add(core);
  const owner = core.users.ownerId();
  for (const id of core.kernel.enabledOf(owner)) {
    if (core.kernel.get(id)?.manifest.contributes?.widgets?.some((w) => w.panel) && !(await core.spaces.get(widgetSpaceId(id)))) await syncWidgets(core, id);
  }
}
