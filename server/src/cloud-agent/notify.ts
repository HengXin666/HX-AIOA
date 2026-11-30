import { CLOUD_AGENT_PLUGIN, pluginChannel, type RouteInfo } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import type { Core } from "../core";

const GROUP_TITLE = "云 Agent";
const SOURCE = { id: "system:cloud-agent", name: GROUP_TITLE, icon: "bot" };
// 回完了要响一下 (走厂商推送与 Web Push); 失败或中断也要让人看到
export const CLOUD_AGENT_ROUTE: RouteInfo = { action: "push", channels: ["ws", "mipush", "wxpusher", "webpush"], reason: "云 Agent 回复" };
// 旧的盯回复超时只静默入群
export const CLOUD_AGENT_QUIET_ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "云 Agent 提醒" };

/** 账号自己的通知群: 主人是插件群; 子号是带账号后缀的群, 只有它自己是成员 (#200)。 */
export const notifyChannel = (core: Core, uid: string): string => (uid === core.users.ownerId() ? pluginChannel(CLOUD_AGENT_PLUGIN) : `${pluginChannel(CLOUD_AGENT_PLUGIN)}-${uid}`);

/** 往接入所属账号的通知群发一条消息 (群第一次用到时建好资料), 推送走宿主 pipeline。 */
export async function notifyPluginGroup(core: Core, uid: string, text: string, route: RouteInfo = CLOUD_AGENT_ROUTE): Promise<void> {
  const channel = notifyChannel(core, uid);
  if (!core.chats.chat(channel)) core.chats.patchChat(channel, { title: GROUP_TITLE });
  if (uid !== core.users.ownerId() && !core.rooms.member(channel, uid)) core.rooms.add(channel, uid, "member");
  const input = messageInput({ text });
  if (typeof input === "string") return;
  await core.pipeline.fromInput({ ...input, channel }, { source: SOURCE, sourceInfo: null }, route);
}
