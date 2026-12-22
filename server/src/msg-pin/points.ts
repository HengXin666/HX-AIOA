import { type MsgPin, type MsgPinAllowIn, type MsgPinAllowOut, POINT_MSG_PIN_ALLOW, POINT_MSG_PIN_LIST } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { run } from "../ctx/grant-points";
import { errCtxPermMissing } from "../ctx/constants";
import { rank } from "../room-access";

// 群内消息置顶的切点 (#1033): 谁能置顶与列表给什么都由这里的 core: 定, 插件在同名切点上包切面
export const ERR_PIN_ROLE = "只有群主和管理员能置顶消息";
const SEND = "send";
const ADMIN_RANK = rank("admin");

/** 切点 msg.pin.allow 的 core: 外接令牌要有 send; 群主与管理员可以, 成员, 不在群里的与接入 key 不行。 */
export const pinAllowCore = async (x: MsgPinAllowIn): Promise<MsgPinAllowOut> => {
  if (x.via === "ctx" && !x.perms.includes(SEND)) return { allow: false, reason: errCtxPermMissing(SEND) };
  if (x.role && rank(x.role) >= ADMIN_RANK) return { allow: true };
  return { allow: false, reason: ERR_PIN_ROLE };
};

/** 切点 msg.pin.list 的 core: 原样给。 */
export const pinListCore = async (x: { pins: MsgPin[] }): Promise<{ pins: MsgPin[] }> => ({ pins: x.pins });

export const pinAllow = (core: Core, x: MsgPinAllowIn) => run(core, POINT_MSG_PIN_ALLOW, x, pinAllowCore);

export const pinList = (core: Core, x: { room: string; viewer: string; pins: MsgPin[] }) => run(core, POINT_MSG_PIN_LIST, x, pinListCore);
