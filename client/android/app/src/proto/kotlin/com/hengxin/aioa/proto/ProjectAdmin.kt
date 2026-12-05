package com.hengxin.aioa.proto

import org.json.JSONObject

// 管理页 (#310) 的纯逻辑与表单: 只读服务端下发的 create / manage / status, 不推算权限; App 与截图共用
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

fun wsRoleLabel(r: WorkspaceRole): String = if (r == WorkspaceRole.ADMIN) "工作区管理员" else "成员"

data class ProjectMember(val uid: String, val role: ProjectRole)

data class WorkspaceMember(val uid: String, val role: WorkspaceRole)

/** GET /workspaces/{id}/members, 同形 { members: [{ member, role }] }; 管理员在前。 */
fun workspaceMembers(o: JSONObject?): List<WorkspaceMember> = projectMembers(o).map {
    WorkspaceMember(it.uid, if (it.role == ProjectRole.ADMIN) WorkspaceRole.ADMIN else WorkspaceRole.MEMBER)
}

/** 工作区里已通过的项目数 (列表行右侧)。 */
fun ProjectsView.projectCount(workspace: String): Int = projects.count { it.workspace == workspace && it.status == ProjectStatus.ACTIVE }

/** 域里有几个群。 */
fun ProjectView.chatCount(domain: String): Int = chats.count { it.domain == domain }

/** 群当前的位置写成一句: 域名, 或平铺在项目下。 */
fun ProjectView.placeLabel(channel: String): String =
    chats.firstOrNull { it.channel == channel }?.domain?.let { d -> domains.firstOrNull { it.id == d }?.name } ?: FLAT_LABEL

const val FLAT_LABEL = "不放进域"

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

/** 邀请加入的工作区摘要: 新手村总在, 后面写勾上的。 */
fun inviteSummary(picked: Set<String>, choices: List<WorkspaceView>): String {
    val names = choices.filter { it.id in picked }.map { it.name }
    return if (names.isEmpty()) "只有$NOVICE_WORKSPACE_NAME" else "$NOVICE_WORKSPACE_NAME + " + names.joinToString(", ")
}

// 账号邀请码的有效期选项 (小时), 服务端上限 30 天; 菜单行只显示当前值
val INVITE_TTL_HOURS = listOf(24, 72, 168, 720)
const val INVITE_TTL_DEFAULT = 72
private const val HOURS_PER_DAY = 24

fun ttlLabel(hours: Int): String = if (hours % HOURS_PER_DAY == 0) "${hours / HOURS_PER_DAY} 天" else "$hours 小时"

/** 可见性的一句说明 (菜单行的次行)。 */
fun accessHint(a: ProjectAccess): String = when (a) {
    ProjectAccess.PUBLIC -> "所有账号都看得到"
    ProjectAccess.WORKSPACE -> "本工作区的人看得到"
    ProjectAccess.INVITE -> "只有项目成员看得到"
}
