// 聊天视图 (群聊与云 Agent 对话共用, 见 ChatRow / ChatScroll / ChatInput) 的纯逻辑与常量
import type { ChatLook } from "../../core/appearance-model";

// 离底部多近算 "在底部": 新消息到达时只有在底部才跟着滚
export const NEAR_BOTTOM_PX = 80;
// 消息列, 状态行与输入卡同一条居中的列 (电脑宽屏不铺满, 同飞书)
export const CHAT_COLUMN = "mx-auto w-full max-w-4xl";
// 消息行头像 (安卓 40dp, 电脑上收一点); ChatRow 头像列 w-9 与它同宽
export const CHAT_AVATAR_PX = 36;
// Multica 排法的头像 (对照 Multica 评论的 md 头像 24px, 名字行 28px 高, 头像与它同高)
export const CHAT_AVATAR_PX_FLAT = 28;
export const chatAvatarPx = (look: ChatLook): number => (look === "qq" ? CHAT_AVATAR_PX : CHAT_AVATAR_PX_FLAT);
// 本地还没确认的消息 (发送中, 上传中) 摆在哪: qq 靠右让出头像列; multica 靠左接在正文那一列 (头像 28 + 间距 10)
export const pendingSide = (look: ChatLook): string => (look === "qq" ? "items-end pr-[2.875rem]" : "items-start pl-[2.375rem]");
// 内联对话 (#861) 每段前的小头像
export const CONV_AVATAR_PX = 24;
// 同一发送者这么久内连发只在第一条画头像与名字
export const GROUP_GAP_MS = 5 * 60_000;

// 一条消息参与分组需要的: 发送者, 时间; broken 为真时 (撤回墓碑等) 下一条一定重新起头; card 为真 (回合卡, 自成一张) 时它与下一条都起头
export type RunKey = { sender: string; ts: number; broken?: boolean; card?: boolean };

/** 这一条要不要画头像与名字: 第一条, 换了发送者, 前一条是墓碑, 隔了 5 分钟以上, 或前后有回合卡 (同安卓 chatGroups)。 */
export function startsRun(prev: RunKey | undefined, cur: RunKey): boolean {
  return !prev || Boolean(prev.broken || prev.card || cur.card) || prev.sender !== cur.sender || cur.ts - prev.ts > GROUP_GAP_MS;
}

// 往上翻时的浮条与打开会话时的未读分隔线 (#399)
export const TXT_TO_LATEST = "回到最新";
export const TXT_NEW_BELOW = "以下为新消息";
export const UNREAD_LINE_ID = "chat-unread-line";
// 跳到第一条未读时最多往前取几页, 再多就停在能取到的最早处
export const UNREAD_MAX_PAGES = 10;
