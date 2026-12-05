package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ProjectAdminTest {
    private fun ws(id: String, manage: Boolean, create: CreateOption, mode: CreateProjectMode? = null, ord: Int = 0, builtin: Boolean = false) =
        WorkspaceView(id, id, builtin, ord, true, manage, create, mode)

    private fun proj(id: String, ws: String, status: ProjectStatus, created: Long = 0) =
        ProjectView(id, ws, id, ProjectAccess.WORKSPACE, status, "u1", created, 0, manage = false, domains = emptyList(), chats = emptyList())

    private val view = ProjectsView(
        listOf(
            ws(NOVICE_WORKSPACE_ID, true, CreateOption.NO, CreateProjectMode.NONE, 0, builtin = true),
            ws("w:b", false, CreateOption.APPROVAL, ord = 2),
            ws("w:a", true, CreateOption.DIRECT, CreateProjectMode.APPROVAL, 1),
            ws("w:c", false, CreateOption.NO, ord = 3),
        ),
        listOf(proj("j:2", "w:a", ProjectStatus.PENDING, 2), proj("j:1", "w:a", ProjectStatus.PENDING, 1), proj("j:3", "w:a", ProjectStatus.ACTIVE), proj("j:4", "w:b", ProjectStatus.PENDING)),
        emptyList(),
    )

    @Test
    fun 能建项目的工作区_只看服务端create_按ord() {
        assertEquals(listOf("w:a", "w:b"), view.creatable().map { it.id })
    }

    @Test
    fun 待审批_只数我管理的工作区() {
        assertEquals(listOf("j:1", "j:2"), view.pending("w:a").map { it.id })
        assertEquals(2, view.toApprove())
    }

    @Test
    fun 新手村不给改谁能新建项目_也不进邀请选项() {
        assertFalse(view.workspaces.first { it.id == NOVICE_WORKSPACE_ID }.createEditable())
        assertTrue(view.workspaces.first { it.id == "w:a" }.createEditable())
        assertFalse(view.workspaces.first { it.id == "w:b" }.createEditable())
        assertEquals(listOf("w:a"), view.inviteChoices().map { it.id })
    }

    @Test
    fun 邀请工作区摘要_新手村总在() {
        assertEquals("只有新手村", inviteSummary(emptySet(), view.inviteChoices()))
        assertEquals("新手村 + w:a", inviteSummary(setOf("w:a", "w:x"), view.inviteChoices()))
    }

    @Test
    fun 邀请有效期_菜单只给服务端上限内的整天() {
        assertEquals(listOf("1 天", "3 天", "7 天", "30 天"), INVITE_TTL_HOURS.map(::ttlLabel))
        assertEquals("5 小时", ttlLabel(5))
        assertTrue(INVITE_TTL_DEFAULT in INVITE_TTL_HOURS)
    }

    @Test
    fun 成员解码_管理员在前_不认识的身份当成员() {
        val o = JSONObject("""{"members":[{"member":"u2","role":"member"},{"member":"u3","role":"admin"},{"member":"u1","role":"x"},{"role":"admin"}]}""")
        assertEquals(listOf(ProjectMember("u3", ProjectRole.ADMIN), ProjectMember("u1", ProjectRole.MEMBER), ProjectMember("u2", ProjectRole.MEMBER)), projectMembers(o))
    }

    @Test
    fun 工作区成员解码_与项目数_域里群数() {
        val o = JSONObject("""{"members":[{"member":"u2","role":"member"},{"member":"u1","role":"admin"}]}""")
        assertEquals(listOf(WorkspaceMember("u1", WorkspaceRole.ADMIN), WorkspaceMember("u2", WorkspaceRole.MEMBER)), workspaceMembers(o))
        assertEquals(1, view.projectCount("w:a"))
        val p = ProjectView(
            "j:x", "w:a", "AI开发", ProjectAccess.WORKSPACE, ProjectStatus.ACTIVE, "u1", 0, 0, manage = true,
            domains = listOf(DomainView("d:fe", "前端", 0)), chats = listOf(PlaceView("c1", "d:fe", 0), PlaceView("c2", null, 1)),
        )
        assertEquals(1, p.chatCount("d:fe"))
        assertEquals("前端", p.placeLabel("c1"))
        assertEquals(FLAT_LABEL, p.placeLabel("c2"))
    }
}
