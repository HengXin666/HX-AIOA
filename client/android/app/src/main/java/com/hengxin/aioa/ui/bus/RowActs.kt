package com.hengxin.aioa.ui.bus

import com.hengxin.hxui.rememberKitCopy
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.hengxin.aioa.data.MessageDb
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.RevealAction
import com.hengxin.aioa.proto.GroupFacts
import com.hengxin.aioa.proto.GroupRole
import com.hengxin.aioa.proto.NotifyMode
import com.hengxin.aioa.proto.RowAct
import com.hengxin.aioa.proto.manageHere
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ChatPage
import com.hengxin.aioa.ui.ListDialog
import com.hengxin.aioa.ui.canNotifyGroup
import com.hengxin.aioa.ui.chat.ROLE_ADMIN
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import com.hengxin.aioa.ui.chat.SheetAction

// 会话行的左滑与长按 (#359; 域行随 #2426 下线): 哪些操作由 proto/RowActions.kt 按身份算, 这里只把操作接到已有接口上
private fun roleOf(role: String?): GroupRole? = when (role) {
    null, ROLE_OWNER -> GroupRole.OWNER
    ROLE_ADMIN -> GroupRole.ADMIN
    else -> GroupRole.MEMBER
}

@Composable
internal fun groupFacts(model: ChatModel, group: String, unread: Int): GroupFacts {
    val meta = model.groups.directory.metas[group]
    val view by model.projects.view.collectAsState()
    // 能挪: 群所在的项目我能管理且已有域 (#461); 只在同一个项目里挪
    val home = view.projectOfChat(group)?.let { view.manageHere(it) }
    return GroupFacts(
        pinned = meta?.pinned == true,
        unread = unread,
        canNotify = canNotifyGroup(model, group),
        muted = meta?.notify == NotifyMode.MUTE,
        // 主人的群资料没有 role (看全部群, 等同群主); 只经项目可见还没资料的群算不上成员
        role = if (meta == null) null else roleOf(meta.role),
        dm = meta?.isDm == true,
        memo = group == MessageDb.MEMO_GROUP,
        shared = meta?.shared == true,
        canTune = meta?.canTune ?: true,
        canMove = home?.domains?.isNotEmpty() == true,
    )
}

/** 执行一项群操作; 要确认或要选的 (退出, 删除, 提醒, 标签, 改名) 转成对话框。 */
internal fun runGroupAct(model: ChatModel, group: String, act: RowAct, set: (ListDialog?) -> Unit, copy: (String) -> Unit) {
    val g = model.groups
    val dir = g.directory
    when (act) {
        RowAct.PIN, RowAct.UNPIN -> dir.setPinned(group, act == RowAct.PIN)
        RowAct.READ -> g.readAll(listOf(group))
        RowAct.MUTE -> model.notify.setChat(group, NotifyMode.MUTE)
        RowAct.UNMUTE -> model.notify.setChat(group, null)
        RowAct.NOTIFY -> return set(ListDialog.Notify(group))
        RowAct.TAGS -> return set(ListDialog.Tags(group))
        RowAct.RENAME -> { g.openGroup(group); g.editName = true; g.page = ChatPage.SETTINGS }
        RowAct.COPY_ID -> copy(group)
        RowAct.SETTINGS -> { g.openGroup(group); g.page = ChatPage.SETTINGS }
        RowAct.LEAVE, RowAct.DELETE_DM -> return set(ListDialog.Leave(group))
        RowAct.DELETE -> return set(ListDialog.Delete(group))
        RowAct.MOVE -> model.projects.view.value.projectOfChat(group)?.let { return set(ListDialog.Move(it, pick = group)) }
        else -> Unit
    }
    set(null)
}

@Composable
internal fun copier(model: ChatModel): (String) -> Unit {
    val copy = rememberKitCopy()
    return { copy(it); model.groups.directory.error = null }
}

/** 左滑按钮的颜色: 危险项 danger, 免打扰 warning, 其余主色。 */
@Composable
internal fun revealOf(acts: List<RowAct>, run: (RowAct) -> Unit): List<RevealAction> {
    val c = Aioa.colors
    return acts.map { a ->
        val color = when {
            a.danger -> c.danger
            a == RowAct.MUTE || a == RowAct.UNMUTE -> c.warning
            a == RowAct.PIN || a == RowAct.UNPIN -> c.textSecondary
            else -> c.accent
        }
        RevealAction(a.icon, a.label, color) { run(a) }
    }
}

internal fun sheetOf(acts: List<RowAct>, hint: (RowAct) -> String = { "" }, run: (RowAct) -> Unit): List<SheetAction> =
    acts.map { a -> SheetAction(a.icon, a.label, hint(a), danger = a.danger) { run(a) } }
