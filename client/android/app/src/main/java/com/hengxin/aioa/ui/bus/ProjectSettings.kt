package com.hengxin.aioa.ui.bus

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
import com.hengxin.aioa.proto.PENDING_LABEL
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.ProjectMember
import com.hengxin.aioa.proto.ProjectRole
import com.hengxin.aioa.proto.ProjectStatus
import com.hengxin.aioa.proto.accessHint
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.projectMembers
import com.hengxin.aioa.proto.roleLabel
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.PersonFace
import com.hengxin.aioa.ui.settings.SettingsGroup
import com.hengxin.aioa.ui.settings.SettingsPageFrame
import kotlinx.coroutines.launch
import com.hengxin.aioa.kit.KitInlineEdit
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier

private val FACE = 40.dp

/** 没做成时抛出, 给对话框与弹层留在原处显示原因。 */
internal fun ApiReply.orThrow() { error?.let { throw IllegalStateException(it) } }

/**
 * 项目设置 (#310, 推入): 系统设置式分组行。名称点开对话框改, 图标点开换图标弹层 (#411, 与工作区同一个), 可见性是菜单, 域一组 (ProjectDomains.kt, 含移动群弹层),
 * 成员 + 开找人弹层, 成员行 ⋯ 菜单设身份 / 移出, 邀请一行生成项目邀请码 (ProjectInvite.kt),
 * 删除是底部一行危险行 + 二次确认。能不能改只看服务端给的 manage; 报错写在页内或框里。
 */
@Composable
fun ProjectSettingsPage(chat: ChatModel, id: String, back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val view by chat.projects.view.collectAsState()
    val p = view.project(id)
    val users = rememberUsers(chat)
    var members by remember(id) { mutableStateOf<List<ProjectMember>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<String?>(null) }
    val reload: suspend () -> Unit = { val r = ProjectApi.members(context, id); if (r.error == null) members = projectMembers(r.body) else error = r.error }
    // 成功后重取成员, 项目视图随增量帧回来 (这里也补拉一次)
    val done: suspend () -> Unit = { chat.projects.refresh(); reload() }
    val act: (suspend () -> ApiReply) -> Unit = { call -> scope.launch { val r = call(); error = r.error; if (r.error == null) done() } }
    LaunchedEffect(id) { reload() }
    val nameOf = { uid: String -> users[uid]?.name ?: uid }

    SettingsPageFrame(PROJECT_SETTINGS_TITLE, back) {
        if (p == null) return@SettingsPageFrame KitQuiet("项目已删除, 或你已看不到它。")
        error?.let { KitNotice(it, KitTone.Danger, title = "没做成") }
        if (p.status == ProjectStatus.PENDING) KitNotice("工作区管理员通过后, 项目才对其他人可见。", KitTone.Warning, title = PENDING_LABEL)
        SettingsGroup("基本") {
            if (renaming) KitInlineEdit(p.name, { name -> ProjectApi.update(context, id, name, p.access).orThrow(); done() }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), editing = true, onEditingChange = { renaming = it }, label = "名称", placeholder = "例如 前端")
            else MetaRow("名称", status = p.name, end = if (p.manage) ({ MetaChevron() }) else null, onClick = if (p.manage) ({ renaming = true }) else null)
            MetaRow("图标", status = if (p.icon == null) "默认" else "自选", lead = { WsFace(p.icon.orEmpty(), p.name, FACE) }, end = if (p.manage) ({ MetaChevron() }) else null, onClick = if (p.manage) ({ picking = true }) else null)
            MenuRow("可见性", accessLabel(p.access), meta = accessHint(p.access), enabled = p.manage) { close ->
                ProjectAccess.entries.forEach { a ->
                    CheckItem(accessLabel(a), a == p.access, { close(); if (a != p.access) act { ProjectApi.update(context, id, p.name, a) } }, hint = accessHint(a))
                }
            }
        }
        ProjectDomainsGroup(chat, p, done)
        val list = members
        SettingsGroup("成员 ${list?.size ?: ""}".trim(), action = if (p.manage) ({ TopBarSquare("plus", { adding = true }, label = "加成员") }) else null) {
            if (list == null) KitQuiet("加载中")
            list?.forEach { m ->
                var menu by remember(m.uid) { mutableStateOf(false) }
                val u = users[m.uid]
                Box {
                    MetaRow(
                        nameOf(m.uid), u?.handle.orEmpty(), status = roleLabel(m.role),
                        lead = { PersonFace(m.uid, nameOf(m.uid), FACE, avatar = u?.avatar) },
                        end = if (p.manage) ({ Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) }) else null,
                        onClick = if (p.manage) ({ menu = true }) else null,
                    )
                    GlassMenu(menu, { menu = false }, alignEnd = true) {
                        ProjectRole.entries.forEach { r ->
                            CheckItem(if (r == ProjectRole.ADMIN) "设为项目管理员" else "设为成员", r == m.role, {
                                menu = false
                                if (r != m.role) act { ProjectApi.setRole(context, id, m.uid, r) }
                            })
                        }
                        GlassMenuDivider()
                        GlassMenuItem("移出项目", { menu = false; removing = m.uid }, danger = true)
                    }
                }
            }
        }
        if (p.manage && p.status == ProjectStatus.ACTIVE) ProjectInviteGroup(p) { error = it }
        if (p.manage) SettingsGroup {
            MetaRow("删除项目", titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) }, onClick = { deleting = true })
        }
        ConfirmDialog(
            removing != null, "把 ${removing?.let(nameOf)} 移出项目?",
            { removing?.let { ProjectApi.removeMember(context, id, it).orThrow() }; done() }, { removing = null },
            description = "对方会立刻看不到这个项目下的群。", confirmLabel = "移出", tone = ConfirmTone.Destructive,
        )
        ConfirmDialog(
            deleting, "删除 ${p.name}?", { ProjectApi.delete(context, id).orThrow(); chat.projects.refresh(); back() }, { deleting = false },
            description = "成员, 域与项目邀请码一起删掉, 群回到我的项目。不能撤销。", confirmLabel = "删除", tone = ConfirmTone.Destructive,
        )
        if (picking) ProjectIconSheet(chat, id) { picking = false }
        if (adding) AddMemberSheet(users, list.orEmpty().map { it.uid }.toSet(), listOf(ProjectRole.MEMBER, ProjectRole.ADMIN), ::roleLabel, { picked, role ->
            picked.forEach { uid -> ProjectApi.addMember(context, id, uid, role).orThrow() }
            done()
        }) { adding = false }
    }
}
