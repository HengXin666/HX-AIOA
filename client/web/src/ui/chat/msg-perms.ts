import type { RoomRole } from "@hx-aioa/protocol";

// 消息操作权限 (对照安卓 chat/GroupRoomParts.kt canRecall 与 GroupHandler.actions, ChatSelect.kt), 服务端 server/src/recall.ts 再校验

// 真人撤回自己的消息限 2 分钟, 与服务端 RECALL_WINDOW_MS 同值
export const RECALL_WINDOW_MS = 2 * 60_000;

// 删除: 群管理员从所有人的记录里删 (server); 其他人只从本机藏起来 (local)
export type DeleteKind = "server" | "local";

export type MsgPermsInput = {
  seq: number;
  ts: number;
  mine: boolean;
  hasFile: boolean;
  // 我在这个群的身份 (群资料 role); 没加入或私聊为空
  role?: RoomRole;
  // 主账号: 服务端把主人当所有群的管理员
  accountOwner: boolean;
  now: number;
};

export type MsgPerms = {
  favorite: boolean;
  drive: boolean;
  recall: boolean;
  delete: DeleteKind;
};

export const isGroupAdmin = (role: RoomRole | undefined, accountOwner: boolean): boolean => accountOwner || role === "owner" || role === "admin";

export function canRecall(p: Pick<MsgPermsInput, "seq" | "ts" | "mine" | "role" | "accountOwner" | "now">): boolean {
  return p.seq > 0 && (isGroupAdmin(p.role, p.accountOwner) || (p.mine && p.now - p.ts <= RECALL_WINDOW_MS));
}

export const deleteKind = (role: RoomRole | undefined, accountOwner: boolean): DeleteKind => (isGroupAdmin(role, accountOwner) ? "server" : "local");

// 收藏按账号存 (服务端 #429), 人人都能收藏; 多选底栏与单条菜单同一个口径
export const canFavorite = (): boolean => true;

export function msgPerms(p: MsgPermsInput): MsgPerms {
  return {
    // 存网盘时子号存进主人授权的文件夹, 没有可写授权由服务端回 403 说明
    favorite: canFavorite(),
    drive: p.hasFile,
    recall: canRecall(p),
    delete: deleteKind(p.role, p.accountOwner),
  };
}

// 删除确认框的说明, 与安卓同文
export const DELETE_NOTE: Record<DeleteKind, string> = {
  server: "群里所有人都看不到了, 不能恢复。",
  local: "只从本机删除, 群里其他人仍能看到。",
};
