package com.hengxin.aioa.ui.people

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.META_LEAD
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.ChatAvatar
import com.hengxin.aioa.ui.chat.ROLE_ADMIN
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import com.hengxin.aioa.ui.settings.serverHost
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val TITLE_SP = 17
private val EDGE = 16.dp

/** 账号角色的中文 (档案行第一行); 与成员页 "母号" 不同, 身份 sheet 按 layouts-v2 叫主人。 */
fun roleName(role: String?): String = when (role) {
    ROLE_OWNER -> "主人"
    ROLE_ADMIN -> "管理员"
    else -> "成员"
}

/**
 * S18 身份 sheet: 档案 = 服务器 + 账号。今天只有一份会话 (`config/Auth.kt`), 所以只有当前一行;
 * [添加服务器或账号] = 确认后退出当前账号, 回到首次连接页 (S15); 多档案列表与切换等客户端 C1。
 * 入口: 我页账号卡右侧 ⇄; 长按台上 "我" 由外壳接。
 */
@Composable
fun IdentitySheet(chat: ChatModel, onDismiss: () -> Unit) {
    val c = Aioa.colors
    val context = LocalContext.current
    val app = context.applicationContext
    val account = remember { Auth.load(context) }
    val host = remember { serverHost(ConfigStore.read(context)?.server.orEmpty()) }
    val face by Me.face.collectAsState()
    val unread = chat.groups.rows().sumOf { it.unread }
    var ask by remember { mutableStateOf(false) }
    Sheet(onDismiss) {
        Column(Modifier.padding(bottom = EDGE), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("身份", c.text, TITLE_SP, Modifier.padding(horizontal = EDGE, vertical = 8.dp), weight = FontWeight.SemiBold)
            val who = account?.let { it.display.ifEmpty { it.name } } ?: Me.label
            MetaRow(
                "$who$SEP${roleName(account?.role)}",
                listOf(host.ifEmpty { "未配置服务器" }, if (chat.online) "在线" else "离线", "未读 $unread").joinToString(SEP),
                selected = true,
                lead = { ChatAvatar(who, face, META_LEAD) },
                end = { Icon("check", c.text, 18.dp) },
            )
            MetaRow("添加服务器或账号", "今天只能放一个档案: 会先退出当前账号", lead = { GlassGlyph("plus") }, onClick = { ask = true })
            MetaRow("管理档案", "改名, 移除, 排序; 多档案做好后开放", dim = true, lead = { GlassGlyph("sliders-horizontal") })
            Spacer(Modifier.height(4.dp))
        }
    }
    ConfirmDialog(
        ask, "退出 ${host.ifEmpty { "当前服务器" }}?",
        onConfirm = {
            withContext(Dispatchers.IO) { ConfigStore.load(app)?.let { Auth.logout(app, it) } ?: Auth.clear(app) }
            ask = false
            chat.onConfigSaved()
        },
        onDismiss = { ask = false },
        description = "多档案还没做: 先退出当前账号, 再连接新的服务器或账号。本机的消息缓存保留。",
        confirmLabel = "退出并添加",
    )
}
