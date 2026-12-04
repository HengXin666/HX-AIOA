package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.APPROVAL_NOTE
import com.hengxin.aioa.proto.CreateOption
import com.hengxin.aioa.proto.CreateProjectMode
import com.hengxin.aioa.proto.NOVICE_WORKSPACE_ID
import com.hengxin.aioa.proto.NOVICE_WORKSPACE_NAME
import com.hengxin.aioa.proto.PENDING_LABEL
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.ProjectMember
import com.hengxin.aioa.proto.ProjectRole
import com.hengxin.aioa.proto.WorkspaceView
import com.hengxin.aioa.proto.accessHint
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.createEditable
import com.hengxin.aioa.proto.createModeLabel
import com.hengxin.aioa.proto.pending
import com.hengxin.aioa.proto.roleLabel

// 复刻 app/.../ui/bus/ProjectSettings.kt, AddMemberSheet.kt, NewProject.kt 与 settings/WorkspacesPage.kt 的排法 (#310), 数据是假的;
// 头像同 App ChatAvatar 没上传时的吉祥物图
private val PEOPLE = listOf(
    PickPerson("u_me", "恒心", "hengxin"), PickPerson("u_zhou", "周同学", "zhou"), PickPerson("u_lin", "林同学", "lin"),
    PickPerson("u_chen", "陈同学", "chen"), PickPerson("u_wang", "王老师", "wang"), PickPerson("u_li", "李同学", "lixiao"),
)
private val NAMES = PEOPLE.associate { it.id to it }
private val MEMBERS = listOf(ProjectMember("u_me", ProjectRole.ADMIN), ProjectMember("u_zhou", ProjectRole.MEMBER), ProjectMember("u_lin", ProjectRole.MEMBER))

private val ADMIN_WS = listOf(
    WorkspaceView(NOVICE_WORKSPACE_ID, NOVICE_WORKSPACE_NAME, true, 0, true, true, CreateOption.NO, CreateProjectMode.NONE),
    WorkspaceView("w:hxoa", "HX-OA", false, 1, true, true, CreateOption.DIRECT, CreateProjectMode.APPROVAL),
)

@Composable
private fun AdminFace(id: String) = ConvAvatar(mascot(PEOPLE.indexOfFirst { it.id == id } + 3), id, size = 40.dp)

/** 同 App SettingsPageFrame: 琉璃页根 + 页框, 组距 24。 */
@Composable
private fun AdminFrame(title: String, action: PageAction? = null, content: @Composable ColumnScope.() -> Unit) =
    LiuliPage { PageFrame(title, {}, action = action, gap = 24.dp, content = content) }

/** 同 App SettingsGroup: 小标题 13 次要色在外 (右边可带 48 的图标钮), 卡里是行。 */
@Composable
private fun AdminGroup(title: String? = null, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(if (action != null) 0.dp else 8.dp)) {
        title?.let { Row(Modifier.padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) { Box(Modifier.weight(1f)) { Text(it, Aioa.colors.textSecondary, 13, weight = FontWeight.Medium) }; action?.invoke() } }
        ListGroup(content = content)
    }
}

@Composable
private fun DangerRow(title: String) = MetaRow(title, titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) })

/** 同 App ProjectSettingsPage: 基本 (名称 → 对话框, 可见性菜单), 成员 (+ 开弹层, 行 ⋯ 菜单), 删除危险行。 */
@Composable
fun ProjectSettingsShot() {
    val p = SHOT_PROJECTS.project(SHOT_PROJECT)!!
    AdminFrame("项目设置") {
        AdminGroup("基本") {
            MetaRow("名称", status = p.name, end = { MetaChevron() })
            MenuRow("可见性", accessLabel(p.access), meta = accessHint(p.access)) {}
        }
        AdminGroup("成员 ${MEMBERS.size}", action = { TopBarSquare("plus", {}) }) {
            MEMBERS.forEach { m ->
                MetaRow(NAMES[m.uid]!!.name, NAMES[m.uid]!!.handle, status = roleLabel(m.role), lead = { AdminFace(m.uid) }, end = { Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) })
            }
        }
        AdminGroup { DangerRow("删除项目") }
    }
}

/** 同 App AddMemberSheet: 项目设置上弹起的找人弹层, 搜 "同学", 选了一个。 */
@Composable
fun AddMemberSheetShot() {
    Box(Modifier.fillMaxSize()) {
        ProjectSettingsShot()
        Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = Liuli.SCRIM)))
        val shape = androidx.compose.foundation.shape.RoundedCornerShape(Liuli.radius)
        SheetSurface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).liuliShadow(shape, float = true).liuli(shape, OverlayTier.sheet)) {
            val existing = MEMBERS.map { it.uid }.toSet()
            PeoplePicker("添加成员", PEOPLE.filter { it.id !in existing }, "同学", {}, setOf("u_chen"), {}, face = { AdminFace(it.id) }) {
                MenuRow("身份", roleLabel(ProjectRole.MEMBER)) {}
                HxButton("添加 1 人", {}, Modifier.fillMaxWidth().padding(horizontal = 20.dp), size = HxButtonSize.Lg)
            }
        }
    }
}

/** 同 App NewProjectPage: 名称输入框, 工作区与可见性菜单行, 要审批时提示, 唯一主键。 */
@Composable
fun NewProjectShot() {
    AdminFrame("新建项目") {
        Field("测试组", {}, label = "项目名称", placeholder = "例如 前端")
        AdminGroup {
            MenuRow("工作区", "HX-OA") {}
            MenuRow("可见性", accessLabel(ProjectAccess.WORKSPACE), meta = accessHint(ProjectAccess.WORKSPACE)) {}
        }
        KitNotice(APPROVAL_NOTE, KitTone.Warning, title = "HX-OA 要审批")
        HxButton("提交审批", {}, Modifier.fillMaxWidth(), size = HxButtonSize.Lg)
    }
}

/** 同 App WorkspacesPage (母号视角): 右上 + 新建, 每个工作区一组: 谁能新建项目菜单, 待审批行 (⋯ 菜单), 删除危险行。 */
@Composable
fun WorkspacesShot() {
    val pend = SHOT_PROJECTS.pending("w:hxoa")
    AdminFrame("工作区", PageAction("新建", "plus") {}) {
        ADMIN_WS.forEach { w ->
            AdminGroup(w.name) {
                MenuRow("谁能新建项目", createModeLabel(w.createProject ?: CreateProjectMode.NONE), enabled = w.createEditable()) {}
                if (w.id == "w:hxoa") pend.forEach { p ->
                    MetaRow(
                        p.name, "${NAMES[p.createdBy]?.name ?: p.createdBy} 发起 · ${accessLabel(p.access)}", status = PENDING_LABEL, statusColor = Aioa.colors.warning,
                        lead = { GlassGlyph("folder") }, end = { Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) },
                    )
                }
                if (!w.builtin) DangerRow("删除工作区")
            }
        }
    }
}
