package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.WsFilter
import com.hengxin.aioa.kit.wsVisible
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 切换树 (#309): 只到项目一层, 私聊与未归类固定在上, 星标只在项目上。 */
class ProjectTreeTest {
    private fun ws(id: String, name: String, ord: Int) = WorkspaceView(id, name, false, ord, true, false, CreateOption.NO)
    private fun proj(id: String, ws: String, ord: Int, chats: List<PlaceView> = emptyList(), role: ProjectRole? = ProjectRole.MEMBER, access: ProjectAccess = ProjectAccess.WORKSPACE, status: ProjectStatus = ProjectStatus.ACTIVE, domains: List<DomainView> = emptyList()) =
        ProjectView(id, ws, id, access, status, "u", 0, ord, role = role, manage = false, domains = domains, chats = chats)

    private val view = ProjectsView(
        listOf(ws("w:b", "家里", 2), ws("w:a", "HX-OA", 1)),
        listOf(
            ProjectView(DM_PROJECT_ID, "", DM_PROJECT_NAME, ProjectAccess.INVITE, ProjectStatus.ACTIVE, "", 0, 0, "dm", ProjectRole.MEMBER, false, emptyList(), emptyList()),
            proj("开发组", "w:a", 2, listOf(PlaceView("c1", "d1", 1), PlaceView("c2", null, 0)), domains = listOf(DomainView("d1", "前端", 1), DomainView("d0", "后端", 0))),
            proj("产品组", "w:a", 1, role = null, access = ProjectAccess.PUBLIC),
            proj("测试组", "w:a", 3, status = ProjectStatus.PENDING),
            proj("NAS", "w:b", 1, listOf(PlaceView("c3", null, 0))),
        ),
        listOf(StarRef(StarKind.PROJECT, "开发组")),
    )
    private val latest = mapOf("c1" to 5L, "c2" to 9L, "c3" to 3L, "dm:x" to 7L, "loose" to 1L)

    @Test
    fun 两层_工作区按序_项目按序_私聊不进工作区() {
        val t = view.switchTree(latest, null)
        assertEquals(listOf(ALL_PROJECT_ID, DM_PROJECT_ID, UNCLASSIFIED_ID), t.fixed.map { it.id })
        assertEquals(listOf("HX-OA", "家里"), t.groups.map { it.name })
        assertEquals(listOf("产品组", "开发组", "测试组"), t.groups[0].projects.map { it.id })
        assertTrue(t.fixed[0].current)
    }

    @Test
    fun 项目行_可见性_等审批_未加入_星标() {
        val ps = view.switchTree(latest, "开发组").groups[0].projects.associateBy { it.id }
        assertEquals("公开", ps.getValue("产品组").tag)
        assertTrue(ps.getValue("产品组").note.endsWith("未加入"))
        assertTrue(ps.getValue("测试组").pending)
        assertTrue(ps.getValue("开发组").starred && ps.getValue("开发组").current)
        assertEquals(9L, ps.getValue("开发组").latest)
    }

    @Test
    fun 未归类只在有时出现_总线与未归类不能星标() {
        val t = view.switchTree(latest - "loose", null)
        assertFalse(t.fixed.any { it.id == UNCLASSIFIED_ID })
        assertFalse(t.fixed.first().starable)
    }

    @Test
    fun 筛选_我参与的去掉未加入_星标只留星标() {
        val t = view.switchTree(latest, null)
        assertEquals(listOf("开发组", "测试组"), wsVisible(t, WsFilter.MINE).groups[0].projects.map { it.id })
        val s = wsVisible(t, WsFilter.STARRED)
        assertEquals(listOf("开发组"), s.groups.flatMap { it.projects }.map { it.id })
        assertTrue(s.fixed.isEmpty())
    }

    @Test
    fun 首页范围与分段_先平铺再按域序() {
        assertTrue(view.inScope(DM_PROJECT_ID, "dm:x"))
        assertTrue(view.inScope(UNCLASSIFIED_ID, "loose"))
        assertFalse(view.inScope("NAS", "c1"))
        val secs = view.project("开发组")!!.sections()
        assertEquals(listOf(null, "后端", "前端"), secs.map { it.domain?.name })
        assertEquals(listOf("c2"), secs[0].chats.map { it.channel })
        assertEquals(listOf("c1"), secs[2].chats.map { it.channel })
        assertEquals("开发组", view.titleOf("开发组"))
        assertEquals(ALL_PROJECT_NAME, view.titleOf("gone"))
    }
}
