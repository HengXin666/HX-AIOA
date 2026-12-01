// 聊天视图 (群聊与云 Agent 对话共用, 见 ChatRow / ChatScroll / ChatInput) 的纯逻辑与常量

// 离底部多近算 "在底部": 新消息到达时只有在底部才跟着滚
export const NEAR_BOTTOM_PX = 80;
// 同一发送者这么久内连发只在第一条画头像与名字
export const GROUP_GAP_MS = 5 * 60_000;

// 一条消息参与分组需要的: 发送者, 时间; broken 为真时 (撤回墓碑等) 下一条一定重新起头
export type RunKey = { sender: string; ts: number; broken?: boolean };

/** 这一条要不要画头像与名字: 第一条, 换了发送者, 前一条是墓碑, 或隔了 5 分钟以上。 */
export function startsRun(prev: RunKey | undefined, cur: RunKey): boolean {
  return !prev || Boolean(prev.broken) || prev.sender !== cur.sender || cur.ts - prev.ts > GROUP_GAP_MS;
}
