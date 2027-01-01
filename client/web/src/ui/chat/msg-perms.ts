import type { DeleteKind } from "@hx-aioa/protocol";

// 消息操作权限在协议 chat-rules (#526, 与安卓 canRecall / GroupHandler.actions 同一份), 服务端 server/src/recall.ts 再校验
export { canFavorite, canRecall, deleteKind, isGroupAdmin, msgPerms, type DeleteKind, type MsgPerms, type MsgPermsInput } from "@hx-aioa/protocol";

// 删除确认框的说明, 与安卓同文
export const DELETE_NOTE: Record<DeleteKind, string> = {
  server: "群里所有人都看不到了, 不能恢复。",
  local: "只从本机删除, 群里其他人仍能看到。",
};
