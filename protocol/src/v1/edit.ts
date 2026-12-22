import { API_V1 } from "./constants";

// 消息编辑 (#1033 片6): 只能改自己发的, 原地改不换 seq, 带编辑标记与改前正文; 服务端 server/src/edit.ts, 切点 message.edit

// 改前的一版: text 是那时的正文, at 是被改掉的时间
export type EditVersion = { text: string; at: number };
// 编辑标记: at 最后一次改的时间, count 改了几次, history 改前的各版 (旧到新, 最多 EDIT_HISTORY_MAX 条)
export type EditedInfo = { at: number; count: number; history: EditVersion[] };
export type EditBody = { text: string };

// PUT body { text } 改正文, 回改好的整条消息
export const PATH_EVENT_EDIT = `${API_V1}/events/seq/{seq}/edit`;
// 外接令牌 (hxc_) 版 (CLI ctx edit): 同请求同回包, 作者按令牌的机器人身份 ctx:<令牌 id>
export const PATH_CTX_EVENT_EDIT = `${API_V1}/ctx/events/seq/{seq}/edit`;
export const POINT_MESSAGE_EDIT = "message.edit";
export const EDIT_HISTORY_MAX = 10;

/** 记一次编辑: 改前正文进历史, 超出上限丢最旧的。 */
export function editedNext(prev: EditedInfo | undefined, oldText: string, now: number): EditedInfo {
  const history = [...(prev?.history ?? []), { text: oldText, at: now }].slice(-EDIT_HISTORY_MAX);
  return { at: now, count: (prev?.count ?? 0) + 1, history };
}
