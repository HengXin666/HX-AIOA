package com.hengxin.aioa.ui.settings

import android.text.format.DateUtils
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.META_LEAD
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.ui.chat.ChatDirectory
import com.hengxin.aioa.ui.chat.SenderEditSheet
import com.hengxin.aioa.ui.chat.SenderFace
import com.hengxin.aioa.ui.chat.SenderInfo
import com.hengxin.aioa.ui.chat.Senders

/**
 * 系统发送者与云 Agent (#128 #121): 服务端自己发消息用的来源 (第一次发言自动登记), 以及现有云 Agent 的发言身份。
 * 点一行改名, 换头像; 已移出的 Agent 不列 (服务端标 gone, 留着只为旧消息的头像) (#139)。
 */
@Composable
fun SystemSendersPage(dir: ChatDirectory, onBack: (() -> Unit)?) {
    LaunchedEffect(Unit) { dir.refreshSenders() }
    var editing by remember { mutableStateOf<String?>(null) }
    val (agents, system) = Senders.list().filter { !it.gone }.partition { it.agent }
    SettingsPageFrame(SettingsPage.SENDERS.title, onBack) {
        SettingsGroup(footer = "服务端的通知, 提醒, 同步都以这些身份发言; 新的第一次发言时自动出现在这里。改名后新消息按新名字发, 旧消息也按新名字显示。") {
            if (system.isEmpty()) KitQuiet("还没有系统发送者。", Modifier.padding(horizontal = 16.dp))
            SenderRows(system) { editing = it }
        }
        if (agents.isNotEmpty()) SettingsGroup(footer = "现在接在群里的 Agent; 这里改的名字就是 Agent 设置里的名字, 移出群后不再列出。") {
            SenderRows(agents) { editing = it }
        }
    }
    editing?.let { sid -> SenderEditSheet(sid, sid, dir) { editing = null } }
}

@Composable
private fun SenderRows(list: List<SenderInfo>, open: (String) -> Unit) {
    list.forEach { s ->
        val sub = (if (s.alias != null) "默认名 ${s.name} · " else "") + s.sid
        val last = if (s.last > 0) DateUtils.getRelativeTimeSpanString(s.last).toString() else ""
        MetaRow(s.display, sub, status = last, lead = { SenderFace(s.sid, s.display, META_LEAD, agent = s.agent) }, onClick = { open(s.sid) })
    }
}
