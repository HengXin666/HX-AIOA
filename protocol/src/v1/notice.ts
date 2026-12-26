// 系统提醒三档 (#1743): 所有服务发给人的提醒先过切点 notice.emit, 按档决定发不发, 发到哪, 响不响
// need_me: 要我决定或动手, 进收件箱并推送; result: 有结果, 静默进所属群 (没有就收件箱); log: 执行日志, 不生成消息, 只存各服务自己的活动记录
export const NOTICE_LEVELS = ["need_me", "result", "log"] as const;
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];

// 唯一的系统提醒发送者: 各服务不再各开一个机器人, 原来源只作标题前的标签
export const NOTICE_SOURCE_ID = "system:notice";
export const NOTICE_SOURCE_NAME = "通知";
export const NOTICE_SOURCE_ICON = "bell";

// 工作区断开多久才算要我知道 (#1743 主人定 10 分钟), 恢复时原地撤掉, 不另发
export const HXOA_DOWN_NOTICE_MS = 10 * 60_000;

/** 带来源标签的一行: "hxoa: 某某连不上了"。 */
export const noticeTitle = (via: string, line: string): string => `${via}: ${line}`;
