import { API_V1 } from "./constants";
import type { RoomRole } from "./room";

// 群内消息置顶 (#1033 片7): 与群置顶偏好 ChatMeta.pinned (把整个群钉在列表顶) 是两回事, 这里一律叫 msgPin / msg-pins; 服务端 server/src/msg-pin/, 切点 msg.pin.allow msg.pin.list

export type MsgPinUser = { id: string; name: string };
// 置顶那条消息的摘要: 来源名, 正文开头, 发出时间; 撤回或删除了的不在列表里
export type MsgPinPreview = { from: string; text: string; ts: number };
export type MsgPin = { seq: number; by: MsgPinUser; at: number; msg: MsgPinPreview };
// pins 按置顶时间从新到旧
export type MsgPinsReply = { room: string; pins: MsgPin[] };
// 置顶或取消后的回包: changed 为假是本来就是这个状态 (幂等)
export type MsgPinSetReply = MsgPinsReply & { seq: number; pinned: boolean; changed: boolean };
export const FRAME_MSG_PINS = "msg_pins";
// 群里置顶有变化时推整份列表, 收的人同这条消息的 ev 帧 (含能读这个群的 CLI 长连), 拿到直接覆盖本地
export type MsgPinsFrame = { t: typeof FRAME_MSG_PINS; channel: string; pins: MsgPin[] };

// 账号 / 子号 / key: GET 列表; PUT 置顶, DELETE 取消
export const PATH_CHAT_MSG_PINS = `${API_V1}/chats/{channel}/msg-pins`;
export const PATH_CHAT_MSG_PIN = `${API_V1}/chats/{channel}/msg-pins/{seq}`;
// 外接令牌: GET ?room= 列表; PUT / DELETE 按 seq (群由消息定)
export const PATH_CTX_MSG_PINS = `${API_V1}/ctx/msg-pins`;
export const PATH_CTX_MSG_PIN = `${API_V1}/ctx/msg-pins/{seq}`;

export const POINT_MSG_PIN_ALLOW = "msg.pin.allow";
export const POINT_MSG_PIN_LIST = "msg.pin.list";
// 一个群最多置顶这么多条; 摘要正文截到这么多字
export const MSG_PIN_MAX = 50;
export const MSG_PIN_TEXT_MAX = 120;

// 谁在置顶: 账号 (主人, 子号), 接入 key, 外接令牌; perms 只对外接令牌有意义
export type MsgPinVia = "user" | "key" | "ctx";
export type MsgPinAllowIn = { room: string; seq: number; actor: MsgPinUser; role: RoomRole | null; via: MsgPinVia; perms: string[]; on: boolean };
export type MsgPinAllowOut = { allow: boolean; reason?: string };
