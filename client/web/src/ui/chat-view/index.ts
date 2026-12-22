// 聊天视图 (#聊天一致): 群聊 (ui/Conversation, MessageItem, Composer) 与云 Agent 对话 (ui/cloudagent) 共用的消息行, 滚动, 输入框
export { ChatRow, type RowAction } from "./ChatRow";
export { AgentRailList, ChatAgentRail, ChatScroll, ChatStatusLine, JumpPill, UnreadLine, useChatScroll, type ChatAgentRailItem } from "./ChatScroll";
export { useUnreadJump } from "./useUnreadJump";
export { ChatInput, PendingBubble, useDraft } from "./ChatInput";
export { CHAT_AVATAR_PX, chatAvatarPx, CONV_AVATAR_PX, GROUP_GAP_MS, pendingSide, NEAR_BOTTOM_PX, startsRun, TXT_TO_LATEST, UNREAD_MAX_PAGES, type RunKey } from "./model";
