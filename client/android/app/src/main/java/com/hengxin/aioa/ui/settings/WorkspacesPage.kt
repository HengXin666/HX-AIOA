package com.hengxin.aioa.ui.settings

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.META_LEAD
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.TextDialog
import com.hengxin.aioa.kit.WsFace
import com.hengxin.aioa.proto.CREATE_CHOICES
import com.hengxin.aioa.proto.CreateProjectMode
import com.hengxin.aioa.proto.createModeLabel
import com.hengxin.aioa.proto.managed
import com.hengxin.aioa.proto.pending
import com.hengxin.aioa.proto.projectCount
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.bus.ProjectApi
import com.hengxin.aioa.ui.bus.orThrow

internal const val CREATE_TITLE = "谁能新建项目"

/**
 * 我 → 管理 → 工作区 (#310): 只列我管理的工作区, 一行一个 (次行项目数, 右侧待审批数), 点进工作区设置 (页内状态切整页, 返回退回列表);
 * 系统管理员 (母号) 右上 + 开新建工作区对话框。
 */
@Composable
fun WorkspacesPage(chat: ChatModel, onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val view by chat.projects.view.collectAsState()
    val owner = remember { Auth.load(context)?.role == ROLE_OWNER }
    var opened by rememberSaveable { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    var mode by remember { mutableStateOf(CreateProjectMode.ANYONE) }
    BackHandler(enabled = opened != null) { opened = null }
    opened?.let { id -> return WorkspaceSettingsPage(chat, id, owner) { opened = null } }
    val add = if (owner) PageAction("新建", "plus") { creating = true } else null
    SettingsPageFrame(SettingsPage.WORKSPACES.title, onBack, add) {
        val list = view.managed()
        if (list.isEmpty()) KitQuiet("你还不管理任何工作区。")
        else SettingsGroup {
            list.forEach { w ->
                val pend = view.pending(w.id).size
                MetaRow(
                    w.name, "${view.projectCount(w.id)} 个项目", lead = { WsFace(w.icon.orEmpty(), w.name, META_LEAD, com.hengxin.aioa.kit.PlaceKind.WORKSPACE) },
                    status = if (pend > 0) "$pend 个待审批" else "", statusColor = Aioa.colors.warning,
                    end = { MetaChevron() }, onClick = { opened = w.id },
                )
            }
        }
        TextDialog(creating, "新建工作区", "", { name -> ProjectApi.createWorkspace(context, name, mode).orThrow(); chat.projects.refresh() }, { creating = false }, label = "名称", placeholder = "例如 HX-AIOA", confirmLabel = "新建") {
            MenuRow(CREATE_TITLE, createModeLabel(mode)) { close -> CREATE_CHOICES.forEach { m -> CheckItem(createModeLabel(m), m == mode, { mode = m; close() }) } }
        }
    }
}
