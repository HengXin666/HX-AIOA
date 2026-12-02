import { ITEM_PLUGIN_VIEW, spaceWidgets, type ClientRef, type Panel, type Space } from "@hx-aioa/protocol";
import { PROTO_V1 } from "../constants";
import type { Core } from "../core";
import { attOf, sendFrame } from "../sockets";
import { RESERVED_SPACE_PREFIX } from "../spaces";
import { PLUGIN_ORIGIN, clientOfAtt, pushSpace, spaceFor } from "./client";

export const widgetSpaceId = (id: string) => `${RESERVED_SPACE_PREFIX}${id}`;
/** 组件空间是哪个插件的; 不是组件空间返回 null。 */
export const widgetPluginOf = (space: string): string | null => (space.startsWith(RESERVED_SPACE_PREFIX) ? space.slice(RESERVED_SPACE_PREFIX.length) : null);
// 有账号启用着的插件 (#200 起按账号独享: 组件空间只要有一个账号启用就落成, 各账号只看得到自己启用的)
const enabledByAny = (core: Core): Set<string> => new Set(core.kernel.accounts().flatMap((u) => core.kernel.enabledOf(u)));
// 每个 Hub 实例补一次存量 (升级前已启用的插件), 之后只在插件变化时同步
const warmed = new WeakSet<Core>();

/**
 * widgets 扩展点 (#176): 插件静态声明的面板, 有账号启用后落成它自己的插件空间 (widgets:<插件 id>),
 * 没有账号启用或撤销时拆掉。面板是清单里的静态声明, 各账号共用这一份布局, 但只列给启用了的账号 (#200, 见 api-spaces);
 * 插件界面只进插件空间, 不进总览; 落成普通空间后两端的工作台渲染, 显示状态, 推送都现成可用。
 */
export async function syncWidgets(core: Core, id: string): Promise<void> {
  const sid = widgetSpaceId(id);
  const row = core.kernel.get(id);
  const on = enabledByAny(core).has(id);
  // 同一个界面只占一个入口 (#218): 已挂 app.page 或前面面板放过的界面去掉, 去完没有面板就拆空间
  const list = on && row ? spaceWidgets(row.manifest) : [];
  if (!row || !list.length) {
    if (await core.spaces.remove(sid)) core.sockets.toV1Clients({ t: "space_update", id: sid, deleted: true });
    return;
  }
  const panels: Panel[] = list.map((w, i) => ({
    ...w.panel!,
    id: w.id,
    title: w.panel!.title || w.title || w.id,
    // plugin_view 只写 view, 是哪个插件由宿主补上 (#209)
    items: w.panel!.items.map((it) => ({ ...it, id: `w${i}.${it.id}`, ...(it.type === ITEM_PLUGIN_VIEW ? { props: { ...it.props, plugin: id } } : {}) })),
    ...(w.clients ? { clients: w.clients } : {}),
  }));
  const space: Space = { id: sid, title: row.manifest.group?.title ?? row.meta.name, ...(row.manifest.icon ? { icon: row.manifest.icon } : {}), tab: "none", panels };
  const r = await core.spaces.put(space, PLUGIN_ORIGIN + id);
  if ("errors" in r) console.error(`插件 ${id} 的组件落成空间失败:`, r.errors.join("; "));
  // 推送只到主人的界面连接: 主人没启用就让它的界面拿掉这个空间 (子号的界面在 plugin_update 后重拉列表)
  else if (core.kernel.isEnabled(core.users.ownerId(), id)) pushSpace(core, r.space);
  else core.sockets.toV1Clients({ t: "space_update", id: sid, deleted: true });
}

/**
 * 列空间前补齐存量 (每个 Hub 实例只跑一次): 已启用却还没落成的组件空间补上;
 * 已经落成但面板只是 app.page 第二个入口的拆掉 (#218 迁移: 只删空间布局, 启用与插件数据不动)。
 */
export async function warmWidgets(core: Core): Promise<void> {
  if (warmed.has(core)) return;
  warmed.add(core);
  for (const id of enabledByAny(core)) {
    const row = core.kernel.get(id);
    const want = row ? spaceWidgets(row.manifest).length > 0 : false;
    const has = Boolean(await core.spaces.get(widgetSpaceId(id)));
    if (want !== has) await syncWidgets(core, id);
  }
}

/** 这个账号看不看得到这个空间 (#200): 组件空间只给启用了该插件的账号 (主人也一样); 其余空间 (主人手动或 Agent 下发) 只给主人。 */
export function seesSpace(core: Core, uid: string, owner: boolean, id: string): boolean {
  const plugin = widgetPluginOf(id);
  return plugin ? core.kernel.isEnabled(uid, plugin) : owner;
}

/** 这个账号看得到的空间, 按端裁剪 (列表接口与连上时补发共用)。 */
export async function spacesOf(core: Core, uid: string, owner: boolean, ref: ClientRef): Promise<Space[]> {
  await warmWidgets(core);
  return (await core.spaces.list()).filter((s) => seesSpace(core, uid, owner, s.id)).map((s) => spaceFor(core, s, ref)).filter((s) => s !== null);
}

/** 子号启用 / 停用了带组件的插件: 把空间帧推给它自己的界面连接 (主人的连接由 syncWidgets 推)。 */
export async function pushWidgetTo(core: Core, uid: string, id: string): Promise<void> {
  const row = core.kernel.get(id);
  if (uid === core.users.ownerId() || !row || !spaceWidgets(row.manifest).length) return;
  const sid = widgetSpaceId(id);
  const space = core.kernel.isEnabled(uid, id) ? await core.spaces.get(sid) : null;
  for (const ws of core.sockets.clients()) {
    const a = attOf(ws);
    if (a.proto !== PROTO_V1 || a.bg || !a.member || a.uid !== uid) continue;
    const s = space ? spaceFor(core, space, clientOfAtt(a)) : null;
    sendFrame(ws, s ? { t: "space_update", id: sid, space: s } : { t: "space_update", id: sid, deleted: true });
  }
}
