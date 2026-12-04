package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.GlassMenu
import com.hengxin.aioa.kit.GlassMenuItem
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.TextDialog
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.CREATE_CHOICES
import com.hengxin.aioa.proto.CreateProjectMode
import com.hengxin.aioa.proto.PENDING_LABEL
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.WorkspaceView
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.createEditable
import com.hengxin.aioa.proto.createModeLabel
import com.hengxin.aioa.proto.managed
import com.hengxin.aioa.proto.pending
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.bus.ProjectApi
import com.hengxin.aioa.ui.bus.orThrow
import com.hengxin.aioa.ui.bus.rememberUserNames
import kotlinx.coroutines.launch

private const val CREATE_TITLE = "谁能新建项目"

/**
 * 我 → 管理 → 工作区 (#310): 每个我管理的工作区一组行: "谁能新建项目" 菜单 (新手村只读), 待审批项目行 (⋯ 菜单 通过 / 驳回, 驳回二次确认),
 * 系统管理员 (母号) 右上 + 新建工作区 (对话框), 组底危险行删除工作区 (有项目时服务端 409, 报错写在页内)。
 */
@Composable
fun WorkspacesPage(chat: ChatModel, onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val view by chat.projects.view.collectAsState()
    val names = rememberUserNames(chat)
    val owner = remember { Auth.load(context)?.role == ROLE_OWNER }
    var error by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    var mode by remember { mutableStateOf(CreateProjectMode.ANYONE) }
    var rejecting by remember { mutableStateOf<ProjectView?>(null) }
    var dropping by remember { mutableStateOf<WorkspaceView?>(null) }
    val act: (suspend () -> ApiReply) -> Unit = { call -> scope.launch { val r = call(); error = r.error; if (r.error == null) chat.projects.refresh() } }
    val add = if (owner) PageAction("新建", "plus") { creating = true } else null
    SettingsPageFrame(SettingsPage.WORKSPACES.title, onBack, add) {
        error?.let { KitNotice(it, KitTone.Danger, title = "没做成") }
        val list = view.managed()
        if (list.isEmpty()) KitQuiet("你还不管理任何工作区。")
        list.forEach { w ->
            val pend = view.pending(w.id)
            SettingsGroup(w.name) {
                val cur = w.createProject ?: CreateProjectMode.NONE
                MenuRow(CREATE_TITLE, createModeLabel(cur), enabled = w.createEditable()) { close ->
                    CREATE_CHOICES.forEach { m -> CheckItem(createModeLabel(m), m == cur, { close(); if (m != cur) act { ProjectApi.setCreateMode(context, w.id, m) } }) }
                }
                pend.forEach { p ->
                    var menu by remember(p.id) { mutableStateOf(false) }
                    Box {
                        MetaRow(
                            p.name, "${names[p.createdBy] ?: p.createdBy} 发起 · ${accessLabel(p.access)}", status = PENDING_LABEL, statusColor = Aioa.colors.warning,
                            lead = { GlassGlyph("folder") }, end = { Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) }, onClick = { menu = true },
                        )
                        GlassMenu(menu, { menu = false }, alignEnd = true) {
                            GlassMenuItem("通过", { menu = false; act { ProjectApi.approve(context, p.id, true) } }, icon = "check")
                            GlassMenuItem("驳回", { menu = false; rejecting = p }, icon = "x", danger = true)
                        }
                    }
                }
                if (owner && !w.builtin) MetaRow("删除工作区", titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) }, onClick = { dropping = w })
            }
        }
        TextDialog(creating, "新建工作区", "", { name -> ProjectApi.createWorkspace(context, name, mode).orThrow(); chat.projects.refresh() }, { creating = false }, label = "名称", placeholder = "例如 HX-OA", confirmLabel = "新建") {
            MenuRow(CREATE_TITLE, createModeLabel(mode)) { close -> CREATE_CHOICES.forEach { m -> CheckItem(createModeLabel(m), m == mode, { mode = m; close() }) } }
        }
        ConfirmDialog(
            rejecting != null, "驳回 ${rejecting?.name}?", { rejecting?.let { ProjectApi.approve(context, it.id, false).orThrow() }; chat.projects.refresh() }, { rejecting = null },
            description = "驳回会删掉这个申请, 发起人需要重新申请。", confirmLabel = "驳回", tone = ConfirmTone.Destructive,
        )
        ConfirmDialog(
            dropping != null, "删除 ${dropping?.name}?", { dropping?.let { ProjectApi.deleteWorkspace(context, it.id).orThrow() }; chat.projects.refresh() }, { dropping = null },
            description = "里面还有项目时删不掉, 先把项目删掉或移走。", confirmLabel = "删除", tone = ConfirmTone.Destructive,
        )
    }
}
