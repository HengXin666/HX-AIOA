import { MAX_LIVE_ACTIONS, MAX_LIVE_LABEL, checkLive, checkViewAct, navHref, parseNavTarget, pluginChannel, selfChannel, type EventAction, type LiveInfo, type NavTarget, type RouteInfo, type ViewScalar } from "@hx-aioa/protocol";
import { messageInput } from "../../api-events";
import type { Core } from "../../core";

/**
 * 插件发到自己通知群的一条消息 (ctx.notify)。
 * open 是点开去哪 (跳转目标, protocol/src/v1/nav.ts): 消息写 data.open 与 data.url = navHref(open),
 * Web Push / 小米推送一并带上; plugin 目标只能指向调用插件自己, path 由插件界面经 onNavPath 收到。
 * key: 同一个 key 的消息覆盖上一条 (去重键, 安卓通知也原地更新), 用于持续刷新的状态 (如行程进度); 宿主按插件与账号加前缀。
 * live (#223): 实时通知 (进度, 倒计时, 常驻), 要和 key 一起给; silent 的更新只走长连, 不响也不走离线推送。
 * actions (#223): 通知上的按钮 (至多 3 个), 点了直接调本插件界面 view 的动作 call, 不打开 App。
 */
export type PluginNotice = { text: string; title?: string; open?: NavTarget; route?: RouteInfo; key?: string; live?: LiveInfo; actions?: NoticeAction[] };
export type NoticeAction = { call: string; label: string; view: string; style?: "primary" | "danger"; args?: Record<string, ViewScalar> };
// 群标题与发送者; 不给就用插件清单里的名字
export type NoticeLook = { group?: string; source?: { id: string; name: string; icon?: string } };

const WS = "ws";
export const PLUGIN_NOTICE_ROUTE: RouteInfo = { action: "push", channels: [WS, "mipush", "wxpusher", "webpush"], reason: "插件提醒" };

/** 宿主校验跳转目标: 形状合法, plugin 目标只能是调用插件自己 (防越权跳进别的插件界面)。 */
export function checkOpen(plugin: string, raw: unknown): NavTarget {
  const t = parseNavTarget(raw);
  if (!t) throw new Error("open 不是合法的跳转目标");
  if (t.to === "plugin" && t.plugin !== plugin) throw new Error(`open 只能跳到插件自己 (${plugin})`);
  return t;
}

/** 宿主校验通知按钮: 只能调本插件部署里有的界面, call 与 args 按界面动作的规则。 */
export function checkActions(core: Core, plugin: string, list: NoticeAction[]): EventAction[] {
  if (list.length > MAX_LIVE_ACTIONS) throw new Error(`actions 最多 ${MAX_LIVE_ACTIONS} 个`);
  return list.map((a) => {
    const err = checkViewAct({ call: a.call, ...(a.args ? { args: a.args } : {}) });
    if (err) throw new Error(`按钮 ${a.call}: ${err}`);
    if (!a.label || a.label.length > MAX_LIVE_LABEL) throw new Error(`按钮文字 1 到 ${MAX_LIVE_LABEL} 字`);
    if (!core.l2a.hasView(plugin, a.view)) throw new Error(`按钮 ${a.call}: 插件没有界面 ${a.view}`);
    return { id: a.call, label: a.label, ...(a.style ? { style: a.style } : {}), act: { plugin, view: a.view, ...(a.args ? { args: a.args } : {}) } };
  });
}

/** 插件自己的通知群: 主人是插件群, 子号是它自己的 self: 群 (#200)。 */
export const pluginNoticeChannel = (core: Core, plugin: string, uid: string): string => (uid === core.users.ownerId() ? pluginChannel(plugin) : selfChannel(uid, pluginChannel(plugin)));

/** 往插件的通知群发一条消息 (群第一次用到时建好资料), 推送走宿主 pipeline; 子号只走长连。 */
export async function notifyPlugin(core: Core, plugin: string, uid: string, n: PluginNotice, look: NoticeLook = {}): Promise<void> {
  const open = n.open ? checkOpen(plugin, n.open) : undefined;
  const liveErr = n.live ? (n.key ? checkLive(n.live) : "live 要和 key 一起给") : null;
  if (liveErr) throw new Error(liveErr);
  const actions = n.actions?.length ? checkActions(core, plugin, n.actions) : undefined;
  const owner = uid === core.users.ownerId();
  const channel = pluginNoticeChannel(core, plugin, uid);
  const name = look.group ?? core.kernel?.get(plugin)?.manifest.name ?? plugin;
  if (!core.chats.chat(channel)) core.chats.patchChat(channel, { title: name });
  if (!owner && !core.rooms.member(channel, uid)) core.rooms.add(channel, uid, "member");
  const input = messageInput({ text: n.text, ...(n.title ? { title: n.title } : {}) });
  if (typeof input === "string") return;
  if (open && input.kind === "event") input.data = { ...input.data, open, url: navHref(open) };
  if (n.live && input.kind === "event") input.data = { ...input.data, live: n.live };
  if (actions) input.actions = actions;
  if (n.key) input.dedupeKey = `${plugin}:${uid}:${n.key}`;
  const route = n.route ?? PLUGIN_NOTICE_ROUTE;
  // 子号只走长连; 静默的实时更新也只走长连, 免得离线推送每次都响
  const via: RouteInfo = owner && !n.live?.silent ? route : { ...route, channels: route.channels.filter((c) => c === WS) };
  await core.pipeline.fromInput({ ...input, channel }, { source: look.source ?? { id: `system:${plugin}`, name }, sourceInfo: null }, via);
}
