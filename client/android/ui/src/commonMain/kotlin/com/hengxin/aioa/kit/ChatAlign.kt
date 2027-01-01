package com.hengxin.aioa.kit

// 群聊两端对齐 (#530, docs/design/chat-rules.md 第 3, 4 条): 消息菜单的 "更多" 与右下 "n 条新消息" 的口径

const val CHAT_MENU_MORE = "更多"

/** 菜单这一屏给哪几项: 没点 更多 时是常用项, 有收起的项 ([ChatAction.more]) 就在末尾加一颗 更多 (点了换成收起的那几项, 不关菜单)。 */
fun menuPage(actions: List<ChatAction>, expanded: Boolean, expand: () -> Unit): List<ChatAction> {
    val (more, main) = actions.partition { it.more }
    if (expanded) return more
    return if (more.isEmpty()) main else main + ChatAction("ellipsis", CHAT_MENU_MORE, more = true, run = expand)
}

/**
 * 右下 "n 条新消息" (同协议 chat-rules newSince): seen 那条之后别人发的, 不算自己的与系统提示行 (撤回, 删除在安卓是提示行);
 * seen 为 null 是一条都没看过, 全数; seen 已不在列表里 (被删) 不数。
 */
fun freshAfter(msgs: List<ChatMsg>, seen: String?): Int =
    (if (seen == null) msgs else msgs.dropWhile { it.id != seen }.drop(1)).count { !it.who.isMe && !it.notice }

const val CHAT_NEW_BELOW = "以下为新消息"
const val CHAT_TO_LATEST = "回到最新"

/** 右下浮条的字 (同 Web chat-view/unread.ts belowLabel): 有新消息报条数, 否则只是回到最新。 */
fun jumpLabel(fresh: Int): String = if (fresh > 0) "$fresh 条新消息" else CHAT_TO_LATEST

/** id 那条及之后别人发的条数 (不算自己与系统提示): 跳到未读分隔线后它们都算新消息。 */
fun freshFrom(msgs: List<ChatMsg>, id: String): Int = msgs.dropWhile { it.id != id }.count { !it.who.isMe && !it.notice }
