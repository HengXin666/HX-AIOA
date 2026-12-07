package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.ConfirmDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.hengxin.aioa.proto.DomainView
import com.hengxin.aioa.proto.landing
import com.hengxin.aioa.proto.manageHere
import com.hengxin.aioa.ui.bus.DomainIconSheet
import com.hengxin.aioa.ui.bus.MoveChatSheet
import com.hengxin.aioa.ui.bus.NewChatDialog
import com.hengxin.aioa.ui.bus.NewDomainDialog
import com.hengxin.aioa.proto.newGroupProject
import com.hengxin.aioa.proto.NOTIFY_INHERIT_LABEL
import com.hengxin.aioa.proto.notifyLabel
import com.hengxin.aioa.ui.bus.NewProjectDialog
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.aioa.proto.RowAct
import com.hengxin.aioa.proto.menu
import com.hengxin.aioa.ui.bus.copier
import com.hengxin.aioa.ui.bus.domainFacts
import com.hengxin.aioa.ui.bus.groupFacts
import com.hengxin.aioa.ui.bus.runDomainAct
import com.hengxin.aioa.ui.bus.runGroupAct
import com.hengxin.aioa.ui.bus.sheetOf
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.ui.chat.RoomApi

// 列表上弹出的东西: 长按群的操作, 打标签, 新建 / 加入 / 删除
internal sealed interface ListDialog {
    data object NewGroup : ListDialog
    data object Join : ListDialog
    data object NewProject : ListDialog
    // 域是群的文件夹 (#461): 新建域, 在域里建群, 挪群 (pick 预选群, into 预选目标域)
    data object NewDomain : ListDialog
    data class NewChatIn(val project: String, val domain: String) : ListDialog
    data class Move(val project: String, val pick: String? = null, val into: String? = null) : ListDialog
    data class Actions(val group: String) : ListDialog
    data class Notify(val group: String) : ListDialog
    data class DomainNotify(val domain: DomainView) : ListDialog
    data class Rename(val group: String) : ListDialog
    data class Delete(val group: String) : ListDialog
    data class Leave(val group: String) : ListDialog
    data class DomainActions(val domain: DomainView, val project: String, val chats: List<String>, val unread: Int) : ListDialog
    data class DomainFace(val project: String, val domain: String) : ListDialog
    data class Tags(val group: String?) : ListDialog
    data class NewTag(val group: String?) : ListDialog
    data class DropTag(val name: String) : ListDialog
}

@Composable
// openProject: 域长按里的 "域设置" 推入项目设置, 只有首页给
internal fun ListDialogs(model: ChatModel, dialog: ListDialog?, openProject: (String) -> Unit = {}, set: (ListDialog?) -> Unit) {
    val g = model.groups
    val close = { set(null) }
    when (val d = dialog) {
        is ListDialog.Actions -> GroupActions(model, d.group, set)
        is ListDialog.Notify -> GroupNotifySheet(model, d.group, close)
        is ListDialog.DomainNotify -> DomainNotifySheet(model, d.domain, close)
        is ListDialog.Rename -> NameDialog("群名称", d.group, close, g.directory.title(d.group)) { g.directory.rename(d.group, it); true }
        is ListDialog.Delete -> DeleteGroupDialog(g, d.group, close)
        is ListDialog.Leave -> LeaveGroupDialog(g, d.group, close)
        is ListDialog.DomainActions -> {
            val facts = domainFacts(model, d.domain, d.unread, model.projects.view.collectAsState().value.project(d.project)?.manage == true)
            val mode = d.domain.notify ?: model.notify.rules.global
            ActionSheet(d.domain.name, sheetOf(facts.menu(), { if (it == RowAct.NOTIFY) notifyLabel(mode) else "" }) { act ->
                runDomainAct(model, d.project, d.domain, d.chats, act, set) { set(null); openProject(d.project) }
            }, close)
        }
        is ListDialog.DomainFace -> DomainIconSheet(model, d.project, d.domain, close)
        is ListDialog.Tags -> TagSheet(g, d.group, set)
        is ListDialog.NewTag -> NameDialog("新建标签", "例如 工作", { set(ListDialog.Tags(d.group)) }) { name ->
            val ok = g.tags.add(name)
            if (ok && d.group != null) g.tags.assign(d.group, g.tags.of(d.group).toSet() + name.trim())
            ok
        }
        ListDialog.NewProject -> NewProjectDialog(model, close)
        ListDialog.NewDomain -> model.projects.view.collectAsState().value.let { v -> v.manageHere(v.landing(model.projects.entered.value)) }
            ?.let { p -> NewDomainDialog(true, p, close) { model.projects.refresh() } }
        is ListDialog.NewChatIn -> model.projects.view.collectAsState().value.project(d.project)?.let { p -> NewChatDialog(model, p, d.domain, close) { model.projects.refresh() } }
        is ListDialog.Move -> model.projects.view.collectAsState().value.project(d.project)?.let { p -> MoveChatSheet(model, p, { model.projects.refresh() }, close, d.pick, d.into) }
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

/** 长按群: 操作由 proto/RowActions.kt 按身份算 (#359), 危险项在最后并二次确认。 */
@Composable
private fun GroupActions(model: ChatModel, group: String, set: (ListDialog?) -> Unit) {
    val g = model.groups
    val facts = groupFacts(model, group, g.rows().firstOrNull { it.key == group }?.unread ?: 0)
    val mode = model.notify.rules.mode(group)
    val follow = g.directory.metas[group]?.notify == null
    val tags = g.tags.of(group)
    val copy = copier(model)
    val hint: (RowAct) -> String = { a ->
        when (a) {
            RowAct.NOTIFY -> notifyLabel(mode) + if (follow) " ($NOTIFY_INHERIT_LABEL)" else ""
            RowAct.TAGS -> tags.joinToString(", ").ifEmpty { "可以打多个, 列表顶部按标签筛选" }
            else -> ""
        }
    }
    ActionSheet(g.directory.title(group), sheetOf(facts.menu(), hint) { runGroupAct(model, group, it, set, copy) }, { set(null) })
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

/** 退出群 / 删除单聊 (左滑, 长按, #359): 同群设置里的退出, 移出自己; 失败留在框里。 */
@Composable
private fun LeaveGroupDialog(g: ChatGroups, group: String, close: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val dm = g.directory.metas[group]?.isDm == true
    ConfirmDialog(
        true,
        if (dm) "删除这个单聊?" else "退出 \"${g.directory.title(group)}\"?",
        {
            val me = Me.uid ?: error("还没登录")
            RoomApi(context).remove(group, me).getOrThrow()
            g.directory.refreshChats()
        },
        close,
        description = if (dm) "单聊从列表消失, 收不到这里的新消息; 你或对方在资料卡上点 \"发消息\" 会重新打开。" else "退出后收不到这个群的消息, 需要重新被邀请才能回来。",
        confirmLabel = if (dm) "删除" else "退出",
        tone = ConfirmTone.Destructive,
    )
}
