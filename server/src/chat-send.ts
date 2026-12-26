import { SOURCE_TYPE_USER, USER_SOURCE_PREFIX, type Envelope, type RouteInfo, type SendFrame } from "@hx-aioa/protocol";
import { canReadEv } from "./api-chats";
import { agentSourceMentions, chatInput, roomMentions } from "./chat";
import { resent } from "./cid";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, ERR_FORBIDDEN, OWNER_NAME } from "./constants";
import type { Core, Principal } from "./core";
import { attachFile } from "./files/api";
import { ApiFail } from "./http";
import { type Attachment, sendFrame } from "./sockets";
import { groupOf } from "./store";
import { joinOnSend } from "./projects/sync";
import { cardRefOk, mustSee } from "./room-access";
import { hintRoute } from "./rules/engine";
import { topicForSend } from "./topic/service";

const ROUTE_SELF: RouteInfo = hintRoute("quiet", "本人发送");
const ROUTE_ROOM: RouteInfo = hintRoute("room", "群聊");
const OWNER_WHO: Principal = { owner: true };

/** 长连接上的 send 帧: 人发消息 (子号只能发到自己所在的群, 也只能引用 / 转发 / 合并自己看得到的消息)。 */
export async function chatSend(core: Core, ws: WebSocket, att: Attachment, frame: SendFrame, who: Principal | null): Promise<void> {
  const member = att.member ? att.uid : undefined;
  // 母号只能引用 / 转发 / 合并它群列表看得到的消息 (#485)
  const canSee = member === undefined ? (ev: Envelope) => canReadEv(core, OWNER_WHO, ev) : (ev: Envelope) => !!member && !!core.rooms.member(groupOf(ev) ?? "", member);
  const input = await chatInput(core.store, frame, canSee, (card) => cardRefOk(core, card));
  if (typeof input === "string") throw new ApiFail(400, CODE_BAD_REQUEST, input);
  if (frame.file && !who) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  const grp = input.channel ?? "";
  // 母号发到它看不到的群 (#487) 与读一致, 当群不存在
  if (!att.member) mustSee(core, OWNER_WHO, grp);
  // 来源是人 (账号), 不是设备: 同一个人多台设备同一个来源, 名字取账号昵称
  const user = att.uid ? core.users.get(att.uid) : undefined;
  const source = att.uid
    ? { id: USER_SOURCE_PREFIX + att.uid, name: user?.display || user?.name || OWNER_NAME, type: SOURCE_TYPE_USER }
    : { id: att.device, name: OWNER_NAME, type: SOURCE_TYPE_USER };
  const dup = await resent(core, grp, source.id, frame.cid);
  if (dup) {
    sendFrame(ws, { t: "sent", cid: frame.cid, seq: dup.seq, ts: dup.ts });
    return;
  }
  const file = who && frame.file ? attachFile(core, who, frame.file, input.channel) : undefined;
  if (typeof file === "string") throw new ApiFail(400, CODE_BAD_REQUEST, file);
  if (file && input.kind === "event") input.data = { ...input.data, file };
  // 看得到项目就能发, 发言即加入项目 (#259)
  if (att.member && att.uid && !core.rooms.member(grp, att.uid)) joinOnSend(core, grp, att.uid);
  if (att.member && !(att.uid && core.rooms.member(grp, att.uid))) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  // 多人群照常提醒其他人 (发送者自己的设备按 by 认出是自己发的); 只有自己的群不响铃, 也不触发兜底推送
  const shared = !!grp && core.rooms.shared(grp);
  // 母号不在成员表里, 也算本群的人
  if (input.mentions) input.mentions = agentSourceMentions(input.mentions, core.chats.chat(grp)?.agents ?? []);
  if (input.mentions) input.mentions = roomMentions(input.mentions, (uid) => uid === core.users.ownerId() || !!core.rooms.member(grp, uid));
  if (frame.topic) input.topic = topicForSend(core, grp, frame.topic);
  const ev = await core.pipeline.fromInput(input, { source, cid: frame.cid, ...(att.uid ? { by: att.uid } : {}) }, shared ? ROUTE_ROOM : ROUTE_SELF);
  sendFrame(ws, { t: "sent", cid: frame.cid, seq: ev.seq, ts: ev.ts });
  if (grp) core.presence.sent(grp, source.id);
}
