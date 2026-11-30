import { SHARE_NOTICE_ROOM, SHARE_NOTICE_TITLE, selfChannel, shareInviteText, type RouteInfo, type ShareView } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import type { Core } from "../core";

const SOURCE = { id: "system:share", name: SHARE_NOTICE_TITLE, icon: "share-2" };
// 邀请要响一下 (另一个真人发起的); 子号只走长连 (它在线的设备会响), 厂商推送与 Web Push 只发到主人的设备
const ROUTE: RouteInfo = { action: "push", channels: ["ws", "mipush", "wxpusher", "webpush"], reason: "共享邀请" };

/**
 * 共享邀请通知 (#204): 内核发的唯一一种, 进被邀请人自己的通知群 self:<uid>:share (只有他看得到),
 * 文案统一由内核生成; 插件不能发通知。
 */
export async function inviteNotice(core: Core, v: ShareView): Promise<void> {
  const uid = v.member;
  const channel = selfChannel(uid, SHARE_NOTICE_ROOM);
  if (!core.chats.chat(channel)) core.chats.patchChat(channel, { title: SHARE_NOTICE_TITLE });
  const owner = uid === core.users.ownerId();
  if (!owner && !core.rooms.member(channel, uid)) core.rooms.add(channel, uid, "member");
  const input = messageInput({ text: shareInviteText(v.ownerName, v.role, v.label, v.title, v.pluginName) });
  if (typeof input === "string") return;
  const via: RouteInfo = owner ? ROUTE : { ...ROUTE, channels: ROUTE.channels.filter((c) => c === "ws") };
  await core.pipeline.fromInput({ ...input, channel }, { source: SOURCE, sourceInfo: null }, via);
}
