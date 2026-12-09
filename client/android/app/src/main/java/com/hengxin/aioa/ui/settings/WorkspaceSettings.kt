package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.GlassMenu
import com.hengxin.aioa.kit.GlassMenuDivider
import com.hengxin.aioa.kit.GlassMenuItem
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.TopBarSquare
import com.hengxin.aioa.kit.WsFace
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.CREATE_CHOICES
import com.hengxin.aioa.proto.CreateProjectMode
import com.hengxin.aioa.proto.PENDING_LABEL
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.WorkspaceMember
import com.hengxin.aioa.proto.WorkspaceRole
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.createEditable
import com.hengxin.aioa.proto.createModeLabel
import com.hengxin.aioa.proto.pending
import com.hengxin.aioa.proto.workspaceMembers
import com.hengxin.aioa.proto.wsRoleLabel
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.bus.AddMemberSheet
import com.hengxin.aioa.ui.bus.ProjectApi
import com.hengxin.aioa.ui.bus.WorkspaceIconSheet
import com.hengxin.aioa.ui.bus.orThrow
import com.hengxin.aioa.ui.bus.rememberUsers
import com.hengxin.aioa.ui.chat.PersonFace
import kotlinx.coroutines.launch
import com.hengxin.aioa.kit.KitInlineEdit
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier

const val WORKSPACE_SETTINGS_TITLE = "工作区设置"
private val FACE = 40.dp
private val WS_ROLES = listOf(WorkspaceRole.MEMBER, WorkspaceRole.ADMIN)

/**
 * 工作区设置 (#310, 从工作区列表点进): 基本 (名称 → 改名对话框, 只有母号; 谁能新建项目 → 菜单), 成员 (+ 开全员找人弹层, 行 ⋯ 设身份 / 移出),
 * 待审批项目 (行 ⋯ 通过 / 驳回, 驳回二次确认), 最底单独一张卡删除工作区 (母号, 新手村没有)。权限以服务端为准, 报错写在页内或框里。
 */
@Composable
fun WorkspaceSettingsPage(chat: ChatModel, id: String, owner: Boolean, back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val view by chat.projects.view.collectAsState()
    val w = view.workspaces.firstOrNull { it.id == id }
    val users = rememberUsers(chat)
    var members by remember(id) { mutableStateOf<List<WorkspaceMember>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<String?>(null) }
    var rejecting by remember { mutableStateOf<ProjectView?>(null) }
    var dropping by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    val reload: suspend () -> Unit = { val r = ProjectApi.wsMembers(context, id); if (r.error == null) members = workspaceMembers(r.body) else error = r.error }
    val done: suspend () -> Unit = { chat.projects.refresh(); reload() }
    val act: (suspend () -> ApiReply) -> Unit = { call -> scope.launch { val r = call(); error = r.error; if (r.error == null) done() } }
    LaunchedEffect(id) { reload() }
    val nameOf = { uid: String -> users[uid]?.name ?: uid }

    SettingsPageFrame(WORKSPACE_SETTINGS_TITLE, back) {
        if (w == null) return@SettingsPageFrame KitQuiet("工作区已删除, 或你已看不到它。")
        error?.let { KitNotice(it, KitTone.Danger, title = "没做成") }
        val editable = !w.builtin
        SettingsGroup("基本") {
            // 图标 (#399): 能管理就能换, 点开换图标弹层
            MetaRow("图标", status = if (w.icon == null) "默认" else "自选", lead = { WsFace(w.icon.orEmpty(), w.name, FACE, com.hengxin.aioa.kit.PlaceKind.WORKSPACE) }, end = if (w.manage) ({ MetaChevron() }) else null, onClick = if (w.manage) ({ picking = true }) else null)
            if (renaming) KitInlineEdit(w.name, { name -> ProjectApi.renameWorkspace(context, id, name).orThrow(); chat.projects.refresh() }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), editing = true, onEditingChange = { renaming = it }, label = "名称", placeholder = "例如 HX-AIOA")
            else MetaRow("名称", status = w.name, end = if (owner && editable) ({ MetaChevron() }) else null, onClick = if (owner && editable) ({ renaming = true }) else null)
            val cur = w.createProject ?: CreateProjectMode.NONE
            MenuRow(CREATE_TITLE, createModeLabel(cur), enabled = w.createEditable()) { close ->
                CREATE_CHOICES.forEach { m -> CheckItem(createModeLabel(m), m == cur, { close(); if (m != cur) act { ProjectApi.setCreateMode(context, id, m) } }) }
            }
        }
        val list = members
        SettingsGroup("成员 ${list?.size ?: ""}".trim(), action = if (editable) ({ TopBarSquare("plus", { adding = true }, label = "加成员") }) else null) {
            if (list == null) KitQuiet("加载中")
            list?.forEach { m ->
                var menu by remember(m.uid) { mutableStateOf(false) }
                val u = users[m.uid]
                Box {
                    MetaRow(
                        nameOf(m.uid), u?.handle.orEmpty(), status = wsRoleLabel(m.role), lead = { PersonFace(m.uid, nameOf(m.uid), FACE, avatar = u?.avatar) },
                        end = if (editable) ({ Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) }) else null,
                        onClick = if (editable) ({ menu = true }) else null,
                    )
                    GlassMenu(menu, { menu = false }, alignEnd = true) {
                        WS_ROLES.forEach { r ->
                            CheckItem(if (r == WorkspaceRole.ADMIN) "设为工作区管理员" else "设为成员", r == m.role, {
                                menu = false
                                if (r != m.role) act { ProjectApi.putWsMember(context, id, m.uid, r) }
                            })
                        }
                        GlassMenuDivider()
                        GlassMenuItem("移出工作区", { menu = false; removing = m.uid }, danger = true)
                    }
                }
            }
        }
        val pend = view.pending(id)
        SettingsGroup("待审批项目 ${pend.size}") {
            if (pend.isEmpty()) KitQuiet("没有等审批的项目。")
            pend.forEach { p ->
                var menu by remember(p.id) { mutableStateOf(false) }
                Box {
                    MetaRow(
                        p.name, "${nameOf(p.createdBy)} 发起 · ${accessLabel(p.access)}", status = PENDING_LABEL, statusColor = Aioa.colors.warning,
                        lead = { GlassGlyph("layers") }, end = { Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) }, onClick = { menu = true },
                    )
                    GlassMenu(menu, { menu = false }, alignEnd = true) {
                        GlassMenuItem("通过", { menu = false; act { ProjectApi.approve(context, p.id, true) } }, icon = "check")
                        GlassMenuItem("驳回", { menu = false; rejecting = p }, icon = "x", danger = true)
                    }
                }
            }
        }
        if (owner && editable) SettingsGroup {
            MetaRow("删除工作区", titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) }, onClick = { dropping = true })
        }
        ConfirmDialog(
            removing != null, "把 ${removing?.let(nameOf)} 移出工作区?", { removing?.let { ProjectApi.removeWsMember(context, id, it).orThrow() }; done() }, { removing = null },
            description = "对方会看不到这个工作区里只对工作区可见的项目。", confirmLabel = "移出", tone = ConfirmTone.Destructive,
        )
        ConfirmDialog(
            rejecting != null, "驳回 ${rejecting?.name}?", { rejecting?.let { ProjectApi.approve(context, it.id, false).orThrow() }; chat.projects.refresh() }, { rejecting = null },
            description = "驳回会删掉这个申请, 发起人需要重新申请。", confirmLabel = "驳回", tone = ConfirmTone.Destructive,
        )
        ConfirmDialog(
            dropping, "删除 ${w.name}?", { ProjectApi.deleteWorkspace(context, id).orThrow(); chat.projects.refresh(); back() }, { dropping = false },
            description = "里面还有项目时删不掉, 先把项目删掉或移走。不能撤销。", confirmLabel = "删除", tone = ConfirmTone.Destructive,
        )
        if (picking) WorkspaceIconSheet(chat, id) { picking = false }
        if (adding) AddMemberSheet(users, list.orEmpty().map { it.uid }.toSet(), WS_ROLES, ::wsRoleLabel, { picked, role ->
            picked.forEach { uid -> ProjectApi.putWsMember(context, id, uid, role).orThrow() }
            done()
        }) { adding = false }
    }
}
