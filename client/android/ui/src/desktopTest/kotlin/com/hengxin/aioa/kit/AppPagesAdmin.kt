package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import com.hengxin.aioa.proto.APPROVAL_NOTE
import com.hengxin.aioa.proto.CreateOption
import com.hengxin.aioa.proto.CreateProjectMode
import com.hengxin.aioa.proto.F_ACCESS
import com.hengxin.aioa.proto.F_CREATE
import com.hengxin.aioa.proto.F_NAME
import com.hengxin.aioa.proto.F_ROLE
import com.hengxin.aioa.proto.F_USER
import com.hengxin.aioa.proto.F_WORKSPACE
import com.hengxin.aioa.proto.NOVICE_WORKSPACE_ID
import com.hengxin.aioa.proto.NOVICE_WORKSPACE_NAME
import com.hengxin.aioa.proto.PENDING_LABEL
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.ProjectMember
import com.hengxin.aioa.proto.ProjectRole
import com.hengxin.aioa.proto.WorkspaceView
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.addMemberFields
import com.hengxin.aioa.proto.createEditable
import com.hengxin.aioa.proto.createModeField
import com.hengxin.aioa.proto.newProjectFields
import com.hengxin.aioa.proto.newWorkspaceFields
import com.hengxin.aioa.proto.pending
import com.hengxin.aioa.proto.projectFields
import com.hengxin.aioa.proto.roleLabel

// 复刻 app/.../ui/bus/ProjectSettings.kt, NewProject.kt 与 settings/WorkspacesPage.kt 的排法 (#310), 数据是假的
private val NAMES = mapOf("u_me" to "恒心", "u_zhou" to "周同学", "u_lin" to "林同学")
private val MEMBERS = listOf(ProjectMember("u_me", ProjectRole.ADMIN), ProjectMember("u_zhou", ProjectRole.MEMBER), ProjectMember("u_lin", ProjectRole.MEMBER))

private val ADMIN_WS = listOf(
    WorkspaceView(NOVICE_WORKSPACE_ID, NOVICE_WORKSPACE_NAME, true, 0, true, true, CreateOption.NO, CreateProjectMode.NONE),
    WorkspaceView("w:hxoa", "HX-AIOA", false, 1, true, true, CreateOption.DIRECT, CreateProjectMode.APPROVAL),
)
private val CREATE_WS = listOf(
    WorkspaceView("w:hxoa", "HX-AIOA", false, 1, true, false, CreateOption.APPROVAL),
    WorkspaceView("w:home", "家里", false, 2, true, false, CreateOption.DIRECT),
)

/** 同 App ProjectSettingsPage: 基本 (名称, 可见性), 成员 (点开一行设身份 / 移出), 拉人, 删除项目。 */
@Composable
fun ProjectSettingsShot() {
    val p = SHOT_PROJECTS.project(SHOT_PROJECT)!!
    KitPage("项目设置", subtitle = p.name, onBack = {}) {
        KitBlock("基本") {
            KitForm(projectFields(), mapOf(F_NAME to p.name, F_ACCESS to p.access.wire), { _, _ -> }) {
                KitActions(listOf(KitButton("保存", KitTone.Primary) {}), small = true)
            }
        }
        KitBlock("成员", count = MEMBERS.size) {
            MEMBERS.forEachIndexed { i, m ->
                KitRow(
                    NAMES[m.uid] ?: m.uid, m.uid, divider = i > 0, value = roleLabel(m.role),
                    valueTone = if (m.role == ProjectRole.ADMIN) KitTone.Primary else KitTone.Muted, open = i == 1, onClick = {},
                ) {
                    KitActions(listOf(KitButton("设为项目管理员") {}, KitButton("移出项目", KitTone.Danger) {}), small = true)
                }
            }
            KitForm(addMemberFields(), mapOf(F_USER to "", F_ROLE to ProjectRole.MEMBER.wire), { _, _ -> }) {
                KitActions(listOf(KitButton("拉进项目", icon = "plus") {}), small = true)
            }
        }
        KitBlock("删除项目") {
            KitText("成员, 域与项目邀请码一起删掉, 群回到未归类。", size = KitTextSize.S)
            KitActions(listOf(KitButton("删除项目", KitTone.Danger) {}), small = true)
        }
    }
}

/** 同 App NewProjectPage: 选了要审批的工作区时先提示。 */
@Composable
fun NewProjectShot() {
    KitPage("新建项目", onBack = {}) {
        KitBlock(null) {
            KitForm(newProjectFields(CREATE_WS), mapOf(F_WORKSPACE to "w:hxoa", F_NAME to "测试组", F_ACCESS to ProjectAccess.WORKSPACE.wire), { _, _ -> })
            KitNotice(APPROVAL_NOTE, KitTone.Warning, title = "HX-AIOA 要审批")
            KitActions(listOf(KitButton("提交审批", KitTone.Primary, icon = "folder") {}))
        }
    }
}

/** 同 App WorkspacesPage (母号视角): 新建工作区, 每个工作区 "谁能新建项目" 与待审批。 */
@Composable
fun WorkspacesShot() {
    val pend = SHOT_PROJECTS.pending("w:hxoa")
    KitPage("工作区", onBack = {}) {
        KitBlock("新建工作区", icon = "plus") {
            KitForm(newWorkspaceFields(), mapOf(F_NAME to "", F_CREATE to CreateProjectMode.ANYONE.wire), { _, _ -> }) {
                KitActions(listOf(KitButton("建工作区", KitTone.Primary) {}), small = true)
            }
        }
        ADMIN_WS.forEach { w ->
            val list = if (w.id == "w:hxoa") pend else emptyList()
            KitBlock(w.name, icon = "folder", count = list.size) {
                if (w.createEditable()) KitForm(listOf(createModeField()), mapOf(F_CREATE to w.createProject!!.wire), { _, _ -> })
                else KitQuiet("新手村禁止新建项目。")
                if (list.isEmpty()) KitQuiet("没有待审批的项目。")
                list.forEachIndexed { i, p ->
                    KitRow(p.name, "${NAMES[p.createdBy] ?: p.createdBy} 发起 · ${accessLabel(p.access)}", divider = i > 0, tags = listOf(KitTag(PENDING_LABEL, KitTone.Warning)))
                    KitActions(listOf(KitButton("通过", KitTone.Primary) {}, KitButton("驳回", KitTone.Danger) {}), small = true)
                }
                if (!w.builtin) KitActions(listOf(KitButton("删除工作区", KitTone.Danger) {}), small = true)
            }
        }
    }
}
