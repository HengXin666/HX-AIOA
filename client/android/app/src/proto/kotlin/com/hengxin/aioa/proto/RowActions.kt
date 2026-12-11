package com.hengxin.aioa.proto

// 会话行与域行的左滑与长按操作 (#359, 参考 QQ 会话列表): 只放服务端有接口的; 左滑是长按菜单的子集
enum class RowAct(val icon: String, val label: String, val danger: Boolean = false) {
    PIN("pin", "置顶"),
    UNPIN("pin-off", "取消置顶"),
    READ("check-check", "标为已读"),
    MUTE("bell-off", "免打扰"),
    UNMUTE("bell", "取消免打扰"),
    NOTIFY("bell-ring", "提醒"),
    TAGS("tag", "标签"),
    RENAME("pencil", "重命名"),
    COPY_ID("copy", "复制群号"),
    SETTINGS("settings", "群设置"),
    LEAVE("log-out", "退出群", true),
    DELETE_DM("trash-2", "删除单聊", true),
    DELETE("trash-2", "删除群", true),
    READ_ALL("check-check", "全部标为已读"),
    DOMAIN_SETTINGS("settings", "域设置"),
    // 域是群的文件夹 (#461)
    MOVE("arrow-left-right", "移动群"),
    NEW_CHAT_HERE("message-square-plus", "在这里建群"),
    MOVE_IN("arrow-left-right", "移入群"),
    // 域头像 (#457), 与 Web 侧栏域菜单同
    FACE("image", "换头像"),
}

/** 群在我这边的身份; null = 只经项目可见, 还不是群成员。 */
enum class GroupRole { OWNER, ADMIN, MEMBER }

/** 算一行操作要的事实, 都来自 ChatMeta 与服务端下发的 ProjectsView, 客户端不推算权限。 */
data class GroupFacts(
    val pinned: Boolean,
    val unread: Int,
    val canNotify: Boolean,
    val muted: Boolean,
    val role: GroupRole?,
    val dm: Boolean = false,
    val memo: Boolean = false,
    val shared: Boolean = false,
    val canTune: Boolean = true,
    val canMove: Boolean = false,
)

/** 域行的事实: canNotify 来自 canNotifyDomain, manage 是项目的 manage (#461 建群与移入群也看它)。 */
data class DomainFacts(val unread: Int, val canNotify: Boolean, val muted: Boolean, val manage: Boolean)

private fun GroupFacts.pin() = if (pinned) RowAct.UNPIN else RowAct.PIN
private fun GroupFacts.mute() = (if (muted) RowAct.UNMUTE else RowAct.MUTE).takeIf { canNotify }
private fun GroupFacts.read() = RowAct.READ.takeIf { unread > 0 }

// 删群只有群主; 退出要是多人群里的非群主成员 (DELETE /chats/{id}/members/{我}); 单聊的退出叫删除单聊
private fun GroupFacts.away(): RowAct? = when {
    memo -> null
    dm -> RowAct.DELETE_DM.takeIf { shared }
    role == GroupRole.OWNER -> RowAct.DELETE
    role != null && shared -> RowAct.LEAVE
    else -> null
}

/** 左滑露出的按钮, 从左到右; QQ 是 置顶, 标为已读, 删除。 */
fun GroupFacts.swipe(): List<RowAct> = listOfNotNull(pin(), read(), mute(), away())

/** 长按菜单: 左滑的全部, 再加提醒三态, 标签, 重命名, 复制群号, 群设置。 */
fun GroupFacts.menu(): List<RowAct> = listOfNotNull(
    pin(), read(), mute(),
    RowAct.NOTIFY.takeIf { canNotify },
    RowAct.TAGS,
    RowAct.RENAME.takeIf { canTune && !memo && !dm },
    RowAct.COPY_ID.takeIf { !memo && !dm },
    RowAct.SETTINGS.takeIf { !memo },
    RowAct.MOVE.takeIf { canMove },
    away(),
)

fun DomainFacts.swipe(): List<RowAct> = listOfNotNull(
    RowAct.READ_ALL.takeIf { unread > 0 },
    (if (muted) RowAct.UNMUTE else RowAct.MUTE).takeIf { canNotify },
)

fun DomainFacts.menu(): List<RowAct> = swipe() + listOfNotNull(RowAct.NOTIFY.takeIf { canNotify }) +
    (if (manage) listOf(RowAct.NEW_CHAT_HERE, RowAct.MOVE_IN, RowAct.FACE, RowAct.DOMAIN_SETTINGS) else emptyList())
