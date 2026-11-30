import { CLOUD_AGENT_PLUGIN, pluginChannel, selfChannel, type RouteInfo } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import type { Core } from "../core";

const GROUP_TITLE = "云 Agent";
const SOURCE = { id: "system:cloud-agent", name: GROUP_TITLE, icon: "bot" };
// 回完了要响一下 (走厂商推送与 Web Push); 失败或中断也要让人看到
export const CLOUD_AGENT_ROUTE: RouteInfo = { action: "push", channels: ["ws", "mipush", "wxpusher", "webpush"], reason: "云 Agent 回复" };
// 旧的盯回复超时只静默入群
export const CLOUD_AGENT_QUIET_ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "云 Agent 提醒" };

/** 账号自己的通知群: 主人是插件群; 子号是它自己的通知群 (self:), 只有它是成员, 主人的群列表与推送里都没有 (#200)。 */
export const notifyChannel = (core: Core, uid: string): string => (uid === core.users.ownerId() ? pluginChannel(CLOUD_AGENT_PLUGIN) : selfChannel(uid, pluginChannel(CLOUD_AGENT_PLUGIN)));

/** 往接入所属账号的通知群发一条消息 (群第一次用到时建好资料), 推送走宿主 pipeline。 */
export async function notifyPluginGroup(core: Core, uid: string, text: string, route: RouteInfo = CLOUD_AGENT_ROUTE): Promise<void> {
  const owner = uid === core.users.ownerId();
  const channel = notifyChannel(core, uid);
  if (!core.chats.chat(channel)) core.chats.patchChat(channel, { title: GROUP_TITLE });
  if (!owner && !core.rooms.member(channel, uid)) core.rooms.add(channel, uid, "member");
  const input = messageInput({ text });
  if (typeof input === "string") return;
  // 厂商推送与 Web Push 只发到主人的设备: 子号只走长连 (它在线的设备会响)
  const via: RouteInfo = owner ? route : { ...route, channels: route.channels.filter((c) => c === "ws") };
  await core.pipeline.fromInput({ ...input, channel }, { source: SOURCE, sourceInfo: null }, via);
}
