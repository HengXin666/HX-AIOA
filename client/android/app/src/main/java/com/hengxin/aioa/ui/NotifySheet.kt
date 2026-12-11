package com.hengxin.aioa.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.proto.DomainView
import com.hengxin.aioa.proto.NOTIFY_INHERIT_LABEL
import com.hengxin.aioa.proto.NotifyMode
import com.hengxin.aioa.proto.canNotifyChat
import com.hengxin.aioa.proto.notifyHint
import com.hengxin.aioa.proto.notifyLabel
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction

private val MODES = listOf(NotifyMode.ALL, NotifyMode.DEFAULT, NotifyMode.MUTE)

fun notifyIcon(mode: NotifyMode): String = when (mode) {
    NotifyMode.ALL -> "bell"
    NotifyMode.DEFAULT -> "at-sign"
    NotifyMode.MUTE -> "bell-off"
}

/** 提醒三态 + 跟随上一级 (#259)。current 为这一层显式设的 (null = 没设), inherited 为上一级生效的; pick(null) 即跟随。 */
fun notifyActions(current: NotifyMode?, inherited: NotifyMode, pick: (NotifyMode?) -> Unit): List<SheetAction> =
    MODES.map { m -> SheetAction(notifyIcon(m), notifyLabel(m), notifyHint(m), on = current == m) { pick(m) } } +
        SheetAction("corner-left-up", NOTIFY_INHERIT_LABEL, "现在是 \"${notifyLabel(inherited)}\"", on = current == null) { pick(null) }

@Composable
fun NotifySheet(title: String, current: NotifyMode?, inherited: NotifyMode, pick: (NotifyMode?) -> Unit, close: () -> Unit) =
    ActionSheet(title, notifyActions(current, inherited) { pick(it); close() }, close)

/** 群能不能设提醒: 备忘不能, 项目里没加入的不能 (服务端 403)。 */
@Composable
fun canNotifyGroup(model: ChatModel, group: String): Boolean {
    val view by model.projects.view.collectAsState()
    return group != MessageDb.MEMO_GROUP && view.canNotifyChat(group)
}

/** 群的提醒: 写 ChatMeta.notify; 行上显示生效的那个。 */
@Composable
fun GroupNotifySheet(model: ChatModel, group: String, close: () -> Unit) {
    val rules = model.notify.rules
    NotifySheet("\"${model.groups.directory.title(group)}\" 的提醒", model.groups.directory.metas[group]?.notify, rules.inherited(group), { model.notify.setChat(group, it) }, close)
}

/** 域的提醒: 作用于域下所有群, 群自己设的盖住它; 调用方先看 canNotifyDomain。 */
@Composable
fun DomainNotifySheet(model: ChatModel, domain: DomainView, close: () -> Unit) {
    NotifySheet("域 \"${domain.name}\" 的提醒", domain.notify, model.notify.rules.global, { model.notify.setDomain(domain.id, it) }, close)
}
