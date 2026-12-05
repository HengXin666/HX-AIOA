import type { NotifyMode } from "@hx-aioa/protocol";

// 提醒三态 + 跟随上一级的文案 (#259), 群设置 NotifyRow 与右键菜单 notify-menu 共用; 与 docs/api/chat.md, 安卓 NotifyRules.kt / NotifySheet.kt 同
export const NOTIFY_LABEL: Record<NotifyMode, string> = { all: "全部提醒", default: "默认", mute: "免打扰" };
export const NOTIFY_HINT: Record<NotifyMode, string> = { all: "每条消息都提醒", default: "只提醒 @我 与自己的 Agent", mute: "只提醒 @我 与 @全体" };
export const NOTIFY_MODES: readonly NotifyMode[] = ["all", "default", "mute"];
/** 菜单里 "跟随上一级" 的值: 选它 = 删掉这一层的设置。 */
export const NOTIFY_INHERIT = "inherit";
export const NOTIFY_INHERIT_LABEL = "跟随上一级";
