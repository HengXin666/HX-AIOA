package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.APPROVAL_NOTE
import com.hengxin.aioa.proto.CreateOption
import com.hengxin.aioa.proto.CreateProjectMode
import com.hengxin.aioa.proto.DomainView
import com.hengxin.aioa.proto.NOVICE_WORKSPACE_ID
import com.hengxin.aioa.proto.NOVICE_WORKSPACE_NAME
import com.hengxin.aioa.proto.PENDING_LABEL
import com.hengxin.aioa.proto.PlaceView
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.ProjectRole
import com.hengxin.aioa.proto.ProjectStatus
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.proto.WorkspaceMember
import com.hengxin.aioa.proto.WorkspaceRole
import com.hengxin.aioa.proto.WorkspaceView
import com.hengxin.aioa.proto.accessHint
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.createEditable
import com.hengxin.aioa.proto.createModeLabel
import com.hengxin.aioa.proto.managed
import com.hengxin.aioa.proto.pending
import com.hengxin.aioa.proto.projectCount
import com.hengxin.aioa.proto.wsRoleLabel

// 复刻 app/.../ui/bus/NewProject.kt, settings/WorkspacesPage.kt 与 WorkspaceSettings.kt 的排法 (#310), 数据是假的;
// 结构与 #343 (AppPagesProjects.kt) 对齐: 工作区 HX-AIOA → 项目 产品研发 / AI开发, 项目之间不互通, 各有自己的域与群
const val ADMIN_PROJECT = "j:ai"
private const val ADMIN_WS = "w:hxoa"

private fun adminProj(id: String, ws: String, name: String, ord: Int, chats: List<PlaceView>, domains: List<DomainView>, status: ProjectStatus = ProjectStatus.ACTIVE, by: String = "u_me") =
    ProjectView(id, ws, name, ProjectAccess.WORKSPACE, status, by, 0, ord, role = ProjectRole.ADMIN, manage = true, domains = domains, chats = chats)

val ADMIN_VIEW = ProjectsView(
    listOf(
        WorkspaceView(NOVICE_WORKSPACE_ID, NOVICE_WORKSPACE_NAME, true, 0, true, true, CreateOption.NO, CreateProjectMode.NONE),
        WorkspaceView(ADMIN_WS, "HX-AIOA", false, 1, true, true, CreateOption.APPROVAL, CreateProjectMode.APPROVAL, icon = SHOT_WS_ICON),
        WorkspaceView("w:home", "家里", false, 2, true, true, CreateOption.DIRECT, CreateProjectMode.ANYONE),
    ),
    listOf(
        adminProj(
            "j:pd", ADMIN_WS, "产品研发", 1,
            listOf(PlaceView("产品周会", null, 0), PlaceView("需求评审", "d:req", 0), PlaceView("需求池", "d:req", 1), PlaceView("设计讨论组", "d:design", 0)),
            listOf(DomainView("d:req", "需求", 0), DomainView("d:design", "设计", 1)),
        ),
        adminProj(
            ADMIN_PROJECT, ADMIN_WS, "AI开发", 2,
            listOf(PlaceView("AI开发 总群", null, 0), PlaceView("前端群", "d:fe", 0), PlaceView("组件库", "d:fe", 1), PlaceView("后端群", "d:be", 0), PlaceView("发布群", "d:rel", 0)),
            listOf(DomainView("d:fe", "前端", 0), DomainView("d:be", "后端", 1), DomainView("d:rel", "发布", 2)),
        ),
        adminProj("j:qa", ADMIN_WS, "测试组", 3, emptyList(), emptyList(), ProjectStatus.PENDING, "u_zhou"),
        adminProj("j:nas", "w:home", "家里服务器", 1, listOf(PlaceView("巡检", null, 0), PlaceView("下载", null, 1)), emptyList()),
    ),
    emptyList(),
)

private val WS_MEMBERS = listOf(
    WorkspaceMember("u_me", WorkspaceRole.ADMIN), WorkspaceMember("u_zhou", WorkspaceRole.MEMBER),
    WorkspaceMember("u_lin", WorkspaceRole.MEMBER), WorkspaceMember("u_wang", WorkspaceRole.MEMBER),
)

/** 同 App NewProjectDialog: 在 AI开发 项目首页上 ⊕ 直接开的对话框, 名称一个输入, 工作区与可见性两个菜单行, 要审批时提示, 一个主键。 */
@Composable
fun NewProjectShot() = ShotDialog({ HomePage(HomeState(project = SHOT_PROJECT)) }) {
    val ws = ADMIN_VIEW.workspaces.first { it.id == ADMIN_WS }
    TextDialogBody("新建项目", "测试组", {}, {}, {}, label = "项目名称", placeholder = "例如 AI开发", confirmLabel = "提交审批") {
        MenuRow("工作区", ws.name) {}
        MenuRow("可见性", accessLabel(ProjectAccess.WORKSPACE), meta = accessHint(ProjectAccess.WORKSPACE)) {}
        CompositionLocalProvider(LocalLiuli provides true) { KitNotice(APPROVAL_NOTE, KitTone.Warning, Modifier.padding(horizontal = 16.dp), title = "${ws.name} 要审批") }
    }
}

/** 同 App WorkspacesPage (母号视角): 右上 + 新建, 一行一个工作区 (次行项目数, 右侧待审批数), 点进工作区设置。 */
@Composable
fun WorkspacesShot() {
    ShotFaces { AdminFrame("工作区", PageAction("新建", "plus") {}) {
        AdminGroup {
            ADMIN_VIEW.managed().forEach { w ->
                val pend = ADMIN_VIEW.pending(w.id).size
                MetaRow(
                    w.name, "${ADMIN_VIEW.projectCount(w.id)} 个项目", lead = { WsFace(w.icon.orEmpty(), w.name, META_LEAD) },
                    status = if (pend > 0) "$pend 个待审批" else "", statusColor = Aioa.colors.warning, end = { MetaChevron() },
                )
            }
        }
    } }
}

/** 工作区图标要的吉祥物与自选图, 同首页截图。 */
@Composable
private fun ShotFaces(content: @Composable () -> Unit) = CompositionLocalProvider(
    LocalMascot provides { key, size -> ConvAvatar(mascot(key.hashCode() and 0xFF), key, size = size) },
    LocalIconImage provides shotIconImage,
    content = content,
)

/** 同 App WorkspaceSettingsPage: 基本 (图标, 名称, 谁能新建项目菜单), 成员 (+, 行 ⋯), 待审批项目 (行 ⋯), 最底删除工作区。 */
@Composable
fun WorkspaceSettingsShot() {
    val w = ADMIN_VIEW.workspaces.first { it.id == ADMIN_WS }
    ShotFaces { AdminFrame("工作区设置") {
        AdminGroup("基本") {
            MetaRow("图标", status = if (w.icon == null) "默认" else "自选", lead = { WsFace(w.icon.orEmpty(), w.name, META_LEAD) }, end = { MetaChevron() })
            MetaRow("名称", status = w.name, end = { MetaChevron() })
            MenuRow("谁能新建项目", createModeLabel(w.createProject ?: CreateProjectMode.NONE), enabled = w.createEditable()) {}
        }
        AdminGroup("成员 ${WS_MEMBERS.size}", action = { TopBarSquare("plus", {}) }) {
            WS_MEMBERS.forEach { m -> MetaRow(NAMES[m.uid]!!.name, NAMES[m.uid]!!.handle, status = wsRoleLabel(m.role), lead = { AdminFace(m.uid) }, end = { Ellipsis() }) }
        }
        val pend = ADMIN_VIEW.pending(w.id)
        AdminGroup("待审批项目 ${pend.size}") {
            pend.forEach { p ->
                MetaRow(
                    p.name, "${NAMES[p.createdBy]?.name ?: p.createdBy} 发起 · ${accessLabel(p.access)}", status = PENDING_LABEL, statusColor = Aioa.colors.warning,
                    lead = { GlassGlyph("layers") }, end = { Ellipsis() },
                )
            }
        }
        AdminGroup { DangerRow("删除工作区") }
    } }
}
