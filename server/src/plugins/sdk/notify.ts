import { navHref, parseNavTarget, pluginChannel, selfChannel, type NavTarget, type RouteInfo } from "@hx-aioa/protocol";
import { messageInput } from "../../api-events";
import type { Core } from "../../core";

/**
 * 插件发到自己通知群的一条消息 (ctx.notify)。
 * open 是点开去哪 (跳转目标, protocol/src/v1/nav.ts): 消息写 data.open 与 data.url = navHref(open),
 * Web Push / 小米推送一并带上; plugin 目标只能指向调用插件自己, path 由插件界面经 onNavPath 收到。
 * key: 同一个 key 的消息覆盖上一条 (去重键, 安卓通知也原地更新), 用于持续刷新的状态 (如行程进度); 宿主按插件与账号加前缀。
 */
export type PluginNotice = { text: string; title?: string; open?: NavTarget; route?: RouteInfo; key?: string };
// 群标题与发送者; 不给就用插件清单里的名字
export type NoticeLook = { group?: string; source?: { id: string; name: string; icon?: string } };

export const PLUGIN_NOTICE_ROUTE: RouteInfo = { action: "push", channels: ["ws", "mipush", "wxpusher", "webpush"], reason: "插件提醒" };

/** 宿主校验跳转目标: 形状合法, plugin 目标只能是调用插件自己 (防越权跳进别的插件界面)。 */
export function checkOpen(plugin: string, raw: unknown): NavTarget {
  const t = parseNavTarget(raw);
  if (!t) throw new Error("open 不是合法的跳转目标");
  if (t.to === "plugin" && t.plugin !== plugin) throw new Error(`open 只能跳到插件自己 (${plugin})`);
  return t;
}

/** 插件自己的通知群: 主人是插件群, 子号是它自己的 self: 群 (#200)。 */
export const pluginNoticeChannel = (core: Core, plugin: string, uid: string): string => (uid === core.users.ownerId() ? pluginChannel(plugin) : selfChannel(uid, pluginChannel(plugin)));

/** 往插件的通知群发一条消息 (群第一次用到时建好资料), 推送走宿主 pipeline; 子号只走长连。 */
export async function notifyPlugin(core: Core, plugin: string, uid: string, n: PluginNotice, look: NoticeLook = {}): Promise<void> {
  const open = n.open ? checkOpen(plugin, n.open) : undefined;
  const owner = uid === core.users.ownerId();
  const channel = pluginNoticeChannel(core, plugin, uid);
  const name = look.group ?? core.kernel?.get(plugin)?.manifest.name ?? plugin;
  if (!core.chats.chat(channel)) core.chats.patchChat(channel, { title: name });
  if (!owner && !core.rooms.member(channel, uid)) core.rooms.add(channel, uid, "member");
  const input = messageInput({ text: n.text, ...(n.title ? { title: n.title } : {}) });
  if (typeof input === "string") return;
  if (open && input.kind === "event") input.data = { ...input.data, open, url: navHref(open) };
  if (n.key) input.dedupeKey = `${plugin}:${uid}:${n.key}`;
  const route = n.route ?? PLUGIN_NOTICE_ROUTE;
  const via: RouteInfo = owner ? route : { ...route, channels: route.channels.filter((c) => c === "ws") };
  await core.pipeline.fromInput({ ...input, channel }, { source: look.source ?? { id: `system:${plugin}`, name }, sourceInfo: null }, via);
}
