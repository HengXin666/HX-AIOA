import { CLOUD_AGENT_PLUGIN, type LiveInfo, type NavTarget, type RouteInfo } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { notifyPlugin, pluginNoticeChannel } from "../plugins/sdk/notify";

const GROUP_TITLE = "云 Agent";
const SOURCE = { id: "system:cloud-agent", name: GROUP_TITLE, icon: "bot" };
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
 * live (#223): 同一个 key 原地更新, 发出时 "正在回复" 常驻, 回复落定时同 key 结束并响。
 */
export async function notifyPluginGroup(core: Core, uid: string, text: string, route: RouteInfo = CLOUD_AGENT_ROUTE, link?: CloudAgentLink, live?: { key: string; live: LiveInfo }): Promise<void> {
  await notifyPlugin(core, CLOUD_AGENT_PLUGIN, uid, { text, route, ...(link ? { open: cloudAgentOpen(link) } : {}), ...(live ?? {}) }, { group: GROUP_TITLE, source: SOURCE });
}

// 一条发送的实时通知 key: 发出与回复落定 (回调的 replyTo) 都按 messageId 找到同一条
export const runKey = (messageId: string) => `run:${messageId}`;
export const RUN_DONE: LiveInfo = { ongoing: false };
const RUN_GOING: LiveInfo = { ongoing: true, silent: true };

/** 发出去了: 通知栏常驻一条 "正在回复" (不响), 等回调落定时原地换成结果。 */
export async function notifyRunning(core: Core, uid: string, messageId: string, who: string, text: string, link: CloudAgentLink): Promise<void> {
  await notifyPluginGroup(core, uid, `云 Agent 「${who}」正在回复 "${text}"`, CLOUD_AGENT_ROUTE, link, { key: runKey(messageId), live: RUN_GOING });
}
