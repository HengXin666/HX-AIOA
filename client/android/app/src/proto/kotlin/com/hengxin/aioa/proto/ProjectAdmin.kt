package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitFieldType
import org.json.JSONObject

// 管理页 (#310) 的纯逻辑与表单: 只读服务端下发的 create / manage / status, 不推算权限; App 与截图共用
const val F_NAME = "name"
const val F_ACCESS = "access"
const val F_WORKSPACE = "workspace"
const val F_CREATE = "createProject"
const val F_USER = "user"
const val F_ROLE = "role"
const val INVITE_WS_PREFIX = "ws:"
const val PENDING_LABEL = "等审批"
const val APPROVAL_NOTE = "需管理员审批: 通过前只有你和工作区管理员看得到"

/** 管理员能设的三档; 新手村固定 none, 不给改。 */
val CREATE_CHOICES = listOf(CreateProjectMode.ANYONE, CreateProjectMode.APPROVAL, CreateProjectMode.ADMIN)

fun createModeLabel(m: CreateProjectMode): String = when (m) {
    CreateProjectMode.ANYONE -> "任何成员"
    CreateProjectMode.APPROVAL -> "成员申请, 管理员审批"
    CreateProjectMode.ADMIN -> "只有管理员"
    CreateProjectMode.NONE -> "禁止新建"
}

fun roleLabel(r: ProjectRole): String = if (r == ProjectRole.ADMIN) "项目管理员" else "成员"

data class ProjectMember(val uid: String, val role: ProjectRole)

/** GET /projects/{id}/members 的 { members: [{ member, role }] }。 */
fun projectMembers(o: JSONObject?): List<ProjectMember> {
    val a = o?.optJSONArray("members") ?: return emptyList()
    return (0 until a.length()).mapNotNull { i ->
        val m = a.optJSONObject(i) ?: return@mapNotNull null
        val uid = m.optString("member").ifEmpty { return@mapNotNull null }
        ProjectMember(uid, wireOf<ProjectRole>(m.optString("role")) ?: ProjectRole.MEMBER)
    }.sortedWith(compareBy({ it.role != ProjectRole.ADMIN }, { it.uid }))
}

/** 我能在哪些工作区新建项目 (服务端给的 create 不是 no), 按 ord。 */
fun ProjectsView.creatable(): List<WorkspaceView> = workspaces.filter { it.create != CreateOption.NO }.sortedBy { it.ord }

/** 我管理的工作区 (系统管理员是全部)。 */
fun ProjectsView.managed(): List<WorkspaceView> = workspaces.filter { it.manage }.sortedBy { it.ord }

/** 工作区里等审批的项目。 */
fun ProjectsView.pending(workspace: String): List<ProjectView> =
    projects.filter { it.workspace == workspace && it.status == ProjectStatus.PENDING }.sortedBy { it.created }

/** 我该审批的数量: 我管理的工作区里等审批的项目。 */
fun ProjectsView.toApprove(): Int = managed().sumOf { pending(it.id).size }

/** "谁能新建项目" 能不能改: 服务端只在 manage 时给 createProject, 新手村是 none。 */
fun WorkspaceView.createEditable(): Boolean =
    manage && !builtin && id != NOVICE_WORKSPACE_ID && createProject != null && createProject != CreateProjectMode.NONE

/** 账号邀请可选的工作区: 我管理的, 新手村总在不用选。 */
fun ProjectsView.inviteChoices(): List<WorkspaceView> = managed().filter { it.id != NOVICE_WORKSPACE_ID && !it.builtin }

/** 邀请表单里勾上的工作区 (字段名 ws:<id>)。 */
fun invitedWorkspaces(values: Map<String, Any>): List<String> =
    values.filter { (k, v) -> k.startsWith(INVITE_WS_PREFIX) && v == true }.keys.map { it.removePrefix(INVITE_WS_PREFIX) }.sorted()

fun inviteWorkspaceFields(choices: List<WorkspaceView>): List<KitField> =
    choices.map { KitField(INVITE_WS_PREFIX + it.id, it.name, KitFieldType.Switch) }

private fun accessOptions() = ProjectAccess.entries.map { it.wire to accessLabel(it) }

fun newProjectFields(choices: List<WorkspaceView>): List<KitField> = listOf(
    KitField(F_WORKSPACE, "工作区", KitFieldType.Select, options = choices.map { it.id to it.name }),
    KitField(F_NAME, "项目名称", placeholder = "例如 前端"),
    KitField(F_ACCESS, "可见性", KitFieldType.Select, options = accessOptions(), hint = "公开: 所有账号; 工作区: 本工作区的人; 邀请制: 只有项目成员"),
)

fun projectFields(): List<KitField> = listOf(
    KitField(F_NAME, "名称"),
    KitField(F_ACCESS, "可见性", KitFieldType.Select, options = accessOptions()),
)

fun addMemberFields(): List<KitField> = listOf(
    KitField(F_USER, "拉人进项目", placeholder = "用户名"),
    KitField(F_ROLE, "身份", KitFieldType.Select, options = ProjectRole.entries.map { it.wire to roleLabel(it) }),
)

fun createModeField(label: String = "谁能新建项目"): KitField =
    KitField(F_CREATE, label, KitFieldType.Select, options = CREATE_CHOICES.map { it.wire to createModeLabel(it) })

fun newWorkspaceFields(): List<KitField> = listOf(KitField(F_NAME, "工作区名称", placeholder = "例如 HX-OA"), createModeField())
