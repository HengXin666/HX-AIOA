package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.ConfirmDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.proto.DomainView
import com.hengxin.aioa.proto.landing
import com.hengxin.aioa.proto.newGroupProject
import com.hengxin.aioa.proto.notifyLabel
import com.hengxin.aioa.ui.bus.NewProjectDialog
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import com.hengxin.aioa.ui.chat.SheetAction

// 列表上弹出的东西: 长按群的操作, 打标签, 新建 / 加入 / 删除
internal sealed interface ListDialog {
    data object NewGroup : ListDialog
    data object Join : ListDialog
    data object NewProject : ListDialog
    data class Actions(val group: String) : ListDialog
    data class Notify(val group: String) : ListDialog
    data class DomainNotify(val domain: DomainView) : ListDialog
    data class Rename(val group: String) : ListDialog
    data class Delete(val group: String) : ListDialog
    data class Tags(val group: String?) : ListDialog
    data class NewTag(val group: String?) : ListDialog
    data class DropTag(val name: String) : ListDialog
}

@Composable
internal fun ListDialogs(model: ChatModel, dialog: ListDialog?, set: (ListDialog?) -> Unit) {
    val g = model.groups
    val close = { set(null) }
    when (val d = dialog) {
        is ListDialog.Actions -> GroupActions(model, d.group, set)
        is ListDialog.Notify -> GroupNotifySheet(model, d.group, close)
        is ListDialog.DomainNotify -> DomainNotifySheet(model, d.domain, close)
        is ListDialog.Rename -> NameDialog("群名称", d.group, close, g.directory.title(d.group)) { g.directory.rename(d.group, it); true }
        is ListDialog.Delete -> DeleteGroupDialog(g, d.group, close)
        is ListDialog.Tags -> TagSheet(g, d.group, set)
        is ListDialog.NewTag -> NameDialog("新建标签", "例如 工作", { set(ListDialog.Tags(d.group)) }) { name ->
            val ok = g.tags.add(name)
            if (ok && d.group != null) g.tags.assign(d.group, g.tags.of(d.group).toSet() + name.trim())
            ok
        }
        ListDialog.NewProject -> NewProjectDialog(model, close)
        ListDialog.NewGroup -> NameDialog("新建群", "例如 新闻", close) { name ->
            val view = model.projects.view.value
            g.directory.createGroup(name, view.newGroupProject(view.landing(model.projects.entered.value))) { g.openGroup(it) }
        }
        ListDialog.Join -> JoinDialog(g.pendingInvite.orEmpty(), { close(); g.pendingInvite = null }) { channel ->
            close()
            g.pendingInvite = null
            g.directory.refreshChats()
            g.openGroup(channel)
        }
        // 删标签先确认 (#139), 删完回到管理标签
        is ListDialog.DropTag -> ConfirmDialog(
            true,
            "删除标签 \"${d.name}\"?",
            { g.tags.drop(d.name) },
            { set(ListDialog.Tags(null)) },
            description = "${g.tags.tags[d.name]?.size ?: 0} 个会话会去掉这个标签, 会话本身不受影响; 其它设备同步。",
            confirmLabel = "删除",
            tone = ConfirmTone.Destructive,
        )
        null -> Unit
    }
}

/** 长按群: 置顶, 提醒, 标签, 改名, 删除 (只有群主能删, 备忘不能删)。 */
@Composable
private fun GroupActions(model: ChatModel, group: String, set: (ListDialog?) -> Unit) {
    val g = model.groups
    val dir = g.directory
    val notify = canNotifyGroup(model, group)
    val mode = model.notify.rules.mode(group)
    val meta = dir.metas[group]
    val memo = group == MessageDb.MEMO_GROUP
    val owner = meta?.role == null || meta.role == ROLE_OWNER
    val tags = g.tags.of(group)
    val list = buildList {
        add(SheetAction("pin", if (meta?.pinned == true) "取消置顶" else "置顶") { dir.setPinned(group, meta?.pinned != true); set(null) })
        if (notify) add(SheetAction(notifyIcon(mode), "提醒", notifyLabel(mode) + if (meta?.notify == null) " (跟随上一级)" else "") { set(ListDialog.Notify(group)) })
        add(SheetAction("tag", "标签", tags.joinToString(", ").ifEmpty { "可以打多个, 列表顶部按标签筛选" }) { set(ListDialog.Tags(group)) })
        if ((meta?.canTune ?: true) && !memo && meta?.isDm != true) add(SheetAction("pencil", "重命名") { set(ListDialog.Rename(group)) })
        if (owner && !memo) add(SheetAction("trash-2", "删除群", danger = true) { set(ListDialog.Delete(group)) })
    }
    ActionSheet(dir.title(group), list, { set(null) })
}

/** 打标签 (group 非空) 或管理标签 (group 为空, 点一项删除)。 */
@Composable
private fun TagSheet(g: ChatGroups, group: String?, set: (ListDialog?) -> Unit) {
    val all = g.tags.tags
    val mine = group?.let { g.tags.of(it).toSet() }.orEmpty()
    val list = all.keys.map { t ->
        if (group != null) SheetAction("tag", t, "${all[t]?.size ?: 0} 个会话", on = t in mine) {
            g.tags.assign(group, if (t in mine) mine - t else mine + t)
        } else SheetAction("trash-2", "删除 \"$t\"", "${all[t]?.size ?: 0} 个会话, 会话本身不受影响", danger = true) { set(ListDialog.DropTag(t)) }
    } + SheetAction("plus", "新建标签") { set(ListDialog.NewTag(group)) }
    ActionSheet(group?.let { "给 \"${g.directory.title(it)}\" 打标签" } ?: "管理标签", list, { set(null) })
}
