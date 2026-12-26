import { SHARE_NOTICE_TITLE, shareInviteText, type ShareView } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { emitNotice } from "../notice/emit";

const SOURCE = { id: "system:share", name: SHARE_NOTICE_TITLE, icon: "share-2" };

/**
 * 共享邀请通知 (#204): 另一个真人邀请我, 要我知道 (need_me), 经 notice.emit 进被邀请人自己的收件箱 (#1743);
 * 文案统一由内核生成; 插件不能发通知。子号只走长连, 厂商推送与 Web Push 只发到主人的设备 (core: 按收件人定)。
 */
export async function inviteNotice(core: Core, v: ShareView): Promise<void> {
  await emitNotice(core, { uid: v.member, via: SOURCE, kind: SOURCE.id, level: "need_me", text: shareInviteText(v.ownerName, v.role, v.label, v.title, v.pluginName) });
}
