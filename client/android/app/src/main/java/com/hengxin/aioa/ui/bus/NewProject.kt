package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.proto.APPROVAL_NOTE
import com.hengxin.aioa.proto.CreateOption
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.accessHint
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.creatable
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.settings.PrimaryAction
import com.hengxin.aioa.ui.settings.SettingsGroup
import com.hengxin.aioa.ui.settings.SettingsPageFrame
import kotlinx.coroutines.launch

const val NEW_PROJECT_TITLE = "新建项目"
private const val APPROVAL_HINT = "要审批"

/**
 * 新建项目 (#310, ⊕ 推入): 一个名称输入框, 工作区与可见性是菜单行, 底部唯一主键。
 * 只列服务端说我能建的工作区 (create 不是 no); 要审批的工作区先提示, 建成待审批。报错写在页内。
 */
@Composable
fun NewProjectPage(chat: ChatModel, back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val view by chat.projects.view.collectAsState()
    val choices = view.creatable()
    var name by remember { mutableStateOf("") }
    var wsId by remember { mutableStateOf<String?>(null) }
    var access by remember { mutableStateOf(ProjectAccess.WORKSPACE) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    SettingsPageFrame(NEW_PROJECT_TITLE, back) {
        if (choices.isEmpty()) return@SettingsPageFrame KitQuiet("你所在的工作区都不能新建项目。")
        val ws = choices.firstOrNull { it.id == wsId } ?: choices.first()
        val approval = ws.create == CreateOption.APPROVAL
        Field(name, { name = it; error = null }, label = "项目名称", placeholder = "例如 前端")
        SettingsGroup {
            MenuRow("工作区", ws.name) { close ->
                choices.forEach { w -> CheckItem(w.name, w.id == ws.id, { wsId = w.id; close() }, hint = if (w.create == CreateOption.APPROVAL) APPROVAL_HINT else "") }
            }
            MenuRow("可见性", accessLabel(access), meta = accessHint(access)) { close ->
                ProjectAccess.entries.forEach { a -> CheckItem(accessLabel(a), a == access, { access = a; close() }, hint = accessHint(a)) }
            }
        }
        if (approval) KitNotice(APPROVAL_NOTE, KitTone.Warning, title = "${ws.name} $APPROVAL_HINT")
        error?.let { KitNotice(it, KitTone.Danger, title = "没建成") }
        PrimaryAction(if (approval) "提交审批" else "建项目", enabled = name.isNotBlank() && !busy) {
            busy = true
            scope.launch {
                val n = name.trim()
                val r = ProjectApi.create(context, ws.id, n, access)
                busy = false
                error = r.error
                if (r.error != null) return@launch
                chat.projects.refresh()
                Capsule.show(if (approval) "已提交, 等管理员审批" else "已建好 $n")
                back()
            }
        }
    }
}
