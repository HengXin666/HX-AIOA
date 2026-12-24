import { CLOUD_AGENT_PLUGIN, FN_ICON, type LiveInfo, type MsgCard, type MsgCardState, type NavTarget, type RouteInfo } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { currentNotice, notifyPlugin, pluginNoticeChannel } from "../plugins/sdk/notify";

const GROUP_TITLE = "云 Agent";
const SOURCE = { id: "system:cloud-agent", name: GROUP_TITLE, icon: FN_ICON.agent };
// 回完了要响一下 (走厂商推送与 Web Push); 失败或中断也要让人看到
export const CLOUD_AGENT_ROUTE: RouteInfo = { action: "push", channels: ["ws", "mipush", "wxpusher", "webpush"], reason: "云 Agent 回复" };
// 旧的盯回复超时只静默入群
export const CLOUD_AGENT_QUIET_ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "云 Agent 提醒" };

/** 账号自己的通知群: 主人是插件群; 子号是它自己的通知群 (self:), 只有它是成员, 主人的群列表与推送里都没有 (#200)。 */
export const notifyChannel = (core: Core, uid: string): string => pluginNoticeChannel(core, CLOUD_AGENT_PLUGIN, uid);

// 提醒点开直达那个会话: 插件界面收到的 path 是 [接入, 账号, 会话], 缺的段不带
export type CloudAgentLink = { gateway: string; accountId?: string; projectId?: string };
export function cloudAgentOpen(l: CloudAgentLink): NavTarget {
  const path = [l.gateway, l.accountId, l.accountId ? l.projectId : undefined].filter((s): s is string => Boolean(s));
  return { to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path };
}

/**
 * 往接入所属账号的通知群发一条消息, 推送走宿主 pipeline; link 给了就带跳转目标 (data.open / data.url)。
 * live (#223): 同一个 key 原地更新, 进行中只经长连, 回复落定时同 key 响一次; card (#685) 是整轮的聚合卡片。
 */
export async function notifyPluginGroup(core: Core, uid: string, text: string, route: RouteInfo = CLOUD_AGENT_ROUTE, link?: CloudAgentLink, live?: { key: string; live: LiveInfo; card?: MsgCard }): Promise<void> {
  await notifyPlugin(core, CLOUD_AGENT_PLUGIN, uid, { text, route, ...(link ? { open: cloudAgentOpen(link) } : {}), ...(live ?? {}) }, { group: GROUP_TITLE, source: SOURCE });
}

/** 一次发送在通知群里那张卡片现在的正文与卡片 (没有为 undefined), 用来判断这次重画有没有变化。 */
export function runShown(core: Core, uid: string, messageId: string): { text: string; card?: MsgCard; live?: LiveInfo } | undefined {
  const ev = currentNotice(core, CLOUD_AGENT_PLUGIN, uid, runKey(messageId), { group: GROUP_TITLE, source: SOURCE });
  if (!ev || ev.kind !== "event") return undefined;
  return { text: ev.data.summary ?? ev.data.title, ...(ev.data.card ? { card: ev.data.card } : {}), ...(ev.data.live ? { live: ev.data.live } : {}) };
}

// 切点 hengxin666.cloud-agent.run.push 的 core: 实现 (#685 #1149): 进行中不常驻通知栏 (过程噪音), 第一次落定响一次, 落定后的补发只走长连; 不给 route 用云 Agent 的默认路由
export function runDelivery(state: MsgCardState, first: boolean): { route?: RouteInfo; live: LiveInfo } {
  if (state === "going") return { live: RUN_GOING };
  return { live: first ? RUN_DONE : RUN_LATE };
}

// 一条发送的实时通知 key: 发出与回复落定 (回调的 replyTo) 都按 messageId 找到同一条
export const runKey = (messageId: string) => `run:${messageId}`;
export const RUN_DONE: LiveInfo = { ongoing: false };
// 进行中只经长连原地更新卡片, 不在通知栏常驻 (#1149: "正在回复" 是过程噪音)
const RUN_GOING: LiveInfo = { ongoing: false, silent: true };
const RUN_LATE: LiveInfo = { ongoing: false, silent: true };

/** 卡片是否还在进行中: 看卡片自己的状态; 发出时那条 (notifyRunning) 还没有卡片, 也算进行中。 */
export const runGoing = (shown: { card?: MsgCard } | undefined): boolean => shown !== undefined && (shown.card?.state ?? "going") === "going";

/** 发出去了: 通知群里一条 "正在回复" (不响不常驻), 等回调落定时原地换成结果。 */
export async function notifyRunning(core: Core, uid: string, messageId: string, who: string, text: string, link: CloudAgentLink): Promise<void> {
  await notifyPluginGroup(core, uid, `云 Agent 「${who}」正在回复 "${text}"`, CLOUD_AGENT_ROUTE, link, { key: runKey(messageId), live: RUN_GOING });
}
