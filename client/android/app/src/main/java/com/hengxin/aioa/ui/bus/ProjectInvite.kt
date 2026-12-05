package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.TextDialog
import com.hengxin.aioa.proto.FLAT_LABEL
import com.hengxin.aioa.proto.ProjectInvite
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.parseProjectCode
import com.hengxin.aioa.proto.projectInviteOf
import com.hengxin.aioa.proto.projectInviteText
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.settings.SettingsGroup
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 项目邀请码与项目内建群 (#366): 能不能做只看服务端的 manage, 结果随 projects 增量帧回来
const val JOIN_PROJECT_TITLE = "凭邀请码加入项目"
const val NEW_CHAT_TITLE = "新建群"
internal const val INVITE_ICON = "key-round"
internal const val NEW_CHAT_ICON = "message-square-plus"

private fun until(ts: Long): String = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(ts))

/** 项目设置的 "邀请" 一组: 一行生成 hxp_ 码; 码只显示这一次 (库里只存哈希), 确认框里复制整段 (项目 id + 码)。 */
@Composable
internal fun ProjectInviteGroup(p: ProjectView, onError: (String?) -> Unit) {
    val context = LocalContext.current
    val clip = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var invite by remember { mutableStateOf<ProjectInvite?>(null) }
    SettingsGroup("邀请") {
        MetaRow(
            "项目邀请码", if (busy) "正在生成..." else "生成码发给要加入的人, 邀请制只能凭码进",
            lead = { GlassGlyph(INVITE_ICON) }, end = { MetaChevron() },
            onClick = {
                if (!busy) {
                    busy = true
                    scope.launch {
                        val r = ProjectApi.createInvite(context, p.id)
                        busy = false
                        invite = projectInviteOf(r.body)
                        onError(r.error ?: if (invite == null) "邀请码没生成" else null)
                    }
                }
            },
        )
    }
    invite?.let { inv ->
        val text = projectInviteText(p.name, inv)
        ConfirmDialog(
            true, "项目邀请码", { clip.setText(AnnotatedString(text)) }, { invite = null },
            description = "$text\n\n${until(inv.expires)} 前有效, 最多 ${inv.maxUses} 人使用。码只显示这一次; 对方在 切换项目 → 右上钥匙 粘贴整段即可加入。",
            confirmLabel = "复制",
        )
    }
}

/** 凭项目邀请码加入 (切换项目弹层右上): 粘贴整段, 取出项目 id 与码; 加入后进入那个项目。 */
@Composable
internal fun JoinProjectDialog(chat: ChatModel, open: Boolean, close: () -> Unit, onJoined: (String) -> Unit) {
    val context = LocalContext.current
    TextDialog(
        open, JOIN_PROJECT_TITLE, "",
        { text ->
            val (id, code) = parseProjectCode(text) ?: error("没认出项目邀请码: 要有 j: 开头的项目 id 和 hxp_ 开头的码")
            ProjectApi.join(context, id, code).orThrow()
            chat.projects.refresh().join()
            onJoined(id)
        },
        close, label = "邀请文字", placeholder = "粘贴对方发来的整段", confirmLabel = "加入",
    )
}

/** 在项目里建群 (POST /chats 带 project, 可选域): 一个名称输入 + "放进" 菜单行; domain 是预选的域。 */
@Composable
internal fun NewChatDialog(chat: ChatModel, p: ProjectView, domain: String?, close: () -> Unit, done: suspend () -> Unit) {
    val context = LocalContext.current
    var target by remember(domain) { mutableStateOf(domain) }
    val domains = p.domains.sortedBy { it.ord }
    TextDialog(
        true, NEW_CHAT_TITLE, "",
        { name ->
            if (name.isBlank()) error("群名称不能为空")
            ProjectApi.createChat(context, name, p.id, target).orThrow()
            chat.groups.directory.refreshChats().join()
            done()
        },
        close, label = "群名称", placeholder = "例如 新闻", confirmLabel = "新建",
    ) {
        MenuRow("放进", domains.firstOrNull { it.id == target }?.name ?: FLAT_LABEL, lead = { GlassGlyph(DOMAIN_ICON) }) { shut ->
            CheckItem(FLAT_LABEL, target == null, { target = null; shut() }, icon = "minus")
            domains.forEach { d -> CheckItem(d.name, d.id == target, { target = d.id; shut() }, icon = DOMAIN_ICON) }
        }
    }
}
