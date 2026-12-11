package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.WsProject
import com.hengxin.aioa.kit.wsFold
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 切换树 (#309): 只到项目一层, 私聊固定在上, 星标只在项目上; 没有跨项目的总线 (#334), 没有未归类 (#354)。 */
class ProjectTreeTest {
    private fun ws(id: String, name: String, ord: Int) = WorkspaceView(id, name, false, ord, true, false, CreateOption.NO)
    private fun proj(id: String, ws: String, ord: Int, chats: List<PlaceView> = emptyList(), role: ProjectRole? = ProjectRole.MEMBER, access: ProjectAccess = ProjectAccess.WORKSPACE, status: ProjectStatus = ProjectStatus.ACTIVE, domains: List<DomainView> = emptyList(), manage: Boolean = false) =
        ProjectView(id, ws, id, access, status, "u", 0, ord, role = role, manage = manage, domains = domains, chats = chats)

    private val view = ProjectsView(
        listOf(ws("w:b", "家里", 2), ws("w:a", "HX-OA", 1)),
        listOf(
            ProjectView(DM_PROJECT_ID, "", DM_PROJECT_NAME, ProjectAccess.INVITE, ProjectStatus.ACTIVE, "", 0, 0, "dm", ProjectRole.MEMBER, false, emptyList(), emptyList()),
            proj("开发组", "w:a", 2, listOf(PlaceView("c1", "d1", 1), PlaceView("c2", null, 0)), domains = listOf(DomainView("d1", "前端", 1), DomainView("d0", "后端", 0)), manage = true),
            proj("产品组", "w:a", 1, role = null, access = ProjectAccess.PUBLIC),
            proj("测试组", "w:a", 3, status = ProjectStatus.PENDING),
            proj("NAS", "w:b", 1, listOf(PlaceView("c3", null, 0))),
        ),
        listOf(StarRef(StarKind.PROJECT, "开发组")),
    )
    private val latest = mapOf("c1" to 5L, "c2" to 9L, "c3" to 3L, "dm:x" to 7L, "loose" to 1L)

    @Test
    fun 两层_工作区按序_项目按序_私聊不进工作区() {
        val t = view.switchTree(latest, DM_PROJECT_ID)
        assertEquals(listOf(DM_PROJECT_ID), t.fixed.map { it.id })
        assertEquals(listOf("HX-OA", "家里"), t.groups.map { it.name })
        assertEquals(listOf("产品组", "开发组", "测试组"), t.groups[0].projects.map { it.id })
        assertTrue(t.fixed[0].current)
    }

    @Test
    fun 项目行_可见性_等审批_未加入_星标() {
        val ps = view.switchTree(latest, "开发组").groups[0].projects.associateBy { it.id }
        assertEquals("公开", ps.getValue("产品组").tag)
        // 项目没有自选图标: 空引用, 行上画吉祥物, 不用通用图标
        assertTrue(ps.values.all { it.icon.isEmpty() && it.tag != "工作区" })
        assertTrue(ps.getValue("产品组").note.endsWith("未加入"))
        assertTrue(ps.getValue("测试组").pending)
        assertTrue(ps.getValue("开发组").starred && ps.getValue("开发组").current)
        assertEquals(9L, ps.getValue("开发组").latest)
    }

    @Test
    fun 没有未归类_不在项目里的群不单成一组() {
        // 用户 2026-12-05: "现在不应该有任何"未分组"或"未归类"的内容存在"
        val t = view.switchTree(latest, DM_PROJECT_ID)
        assertEquals(listOf(DM_PROJECT_ID), t.fixed.map { it.id })
        assertTrue(t.groups.flatMap { it.projects }.none { it.name == "未归类" || it.name == "未分组" })
        assertTrue(view.projects.none { "loose" in view.homeChannels(it.id, latest.keys) })
        assertEquals(DM_PROJECT_ID, view.landing("j:unclassified"))
    }

    @Test
    fun 在能管理的项目里新建群带上这个项目_私聊与不能管理的不带() {
        assertEquals("开发组", view.newGroupProject("开发组"))
        assertEquals(null, view.newGroupProject("NAS"))
        assertEquals(null, view.newGroupProject(DM_PROJECT_ID))
        assertEquals(null, view.newGroupProject("gone"))
    }

    @Test
    fun 能管理且已通过的项目首页才能建域与挪群_私聊与等审批的不行() {
        // #461 主人: "对于一个项目, 它的目录下面是可以存在多个群和多个域的, 域相当于一个群的文件夹。"
        assertEquals("开发组", view.manageHere("开发组")?.id)
        assertEquals(null, view.manageHere("NAS"))
        assertEquals(null, view.manageHere(DM_PROJECT_ID))
        assertEquals(null, view.copy(projects = view.projects.map { if (it.id == "测试组") it.copy(manage = true) else it }).manageHere("测试组"))
        assertEquals(null, view.manageHere("gone"))
    }

    @Test
    fun 工作区图标与未读_来自协议与我的会话() {
        val icons = view.copy(workspaces = view.workspaces.map { if (it.id == "w:a") it.copy(icon = "img:abc") else it })
        val t = icons.switchTree(latest, DM_PROJECT_ID, mapOf("c1" to 2, "c2" to 1, "dm:x" to 4))
        assertEquals(listOf("img:abc", ""), t.groups.map { it.icon })
        val picon = view.copy(projects = view.projects.map { if (it.id == "开发组") it.copy(icon = "img:p1") else it }).switchTree(latest, DM_PROJECT_ID)
        assertEquals("img:p1", picon.groups.flatMap { it.projects }.first { it.id == "开发组" }.icon)
        assertEquals("", picon.fixed[0].icon)
        assertEquals(3, t.groups[0].projects.first { it.id == "开发组" }.unread)
        assertEquals(4, t.fixed[0].unread)
    }

    private fun p(id: String, latest: Long, starred: Boolean = false, current: Boolean = false) = WsProject(id, id, "", "", starred = starred, current = current, latest = latest)

    @Test
    fun 收起时只露星标_当前_最近三个_其余进更多_都保持原顺序() {
        // 主人 2026-12-05: "可能只显示星标或者 Top 几个, 点击 更多 后再显示全部内容"
        val ps = listOf(p("a", 1), p("b", 9, starred = true), p("c", 5), p("d", 2, current = true), p("e", 8), p("f", 7), p("g", 6))
        val f = wsFold(ps)
        assertEquals(listOf("b", "d", "e", "f", "g"), f.shown.map { it.id })
        assertEquals(listOf("a", "c"), f.hidden.map { it.id })
        assertTrue(wsFold(ps.take(3)).hidden.isEmpty())
    }

    @Test
    fun 首页范围与分段_先平铺再按域序() {
        assertTrue(view.inScope(DM_PROJECT_ID, "dm:x"))
        assertFalse(view.inScope("NAS", "c1"))
        val secs = view.project("开发组")!!.sections()
        assertEquals(listOf(null, "后端", "前端"), secs.map { it.domain?.name })
        assertEquals(listOf("c2"), secs[0].chats.map { it.channel })
        assertEquals(listOf("c1"), secs[2].chats.map { it.channel })
        assertEquals("开发组", view.titleOf("开发组"))
        assertEquals(DM_PROJECT_NAME, view.titleOf("gone"))
    }

    @Test
    fun 项目之间隔离_私聊只有单聊_项目只有自己的群() {
        val mine = latest.keys
        assertEquals(listOf("dm:x"), view.homeChannels(DM_PROJECT_ID, mine))
        assertEquals(listOf("c2", "c1"), view.homeChannels("开发组", mine))
        assertEquals(listOf("c3"), view.homeChannels("NAS", mine))
        assertFalse(view.inScope(DM_PROJECT_ID, "c1"))
        assertFalse(view.inScope(DM_PROJECT_ID, "loose"))
    }

    @Test
    fun 进行中归属_有会话按会话_Agent任务归私聊() {
        assertTrue(view.ownsActivity(DM_PROJECT_ID, null))
        assertFalse(view.ownsActivity("开发组", null))
        assertTrue(view.ownsActivity("开发组", "c1"))
        assertFalse(view.ownsActivity("NAS", "c1"))
    }

    @Test
    fun 进行中折叠条_只放本项目会话里的_没有会话的哪都不进() {
        assertFalse(view.inFold(DM_PROJECT_ID, null))
        assertFalse(view.inFold("开发组", null))
        assertTrue(view.inFold("开发组", "c1"))
        assertFalse(view.inFold(DM_PROJECT_ID, "c1"))
        assertFalse(view.inFold("NAS", "c1"))
        assertTrue(view.inFold(DM_PROJECT_ID, "dm:x"))
    }

    @Test
    fun 打开App_回上次的项目_没了落私聊_顶栏小字是工作区() {
        assertEquals(DM_PROJECT_ID, view.landing(null))
        assertEquals("开发组", view.landing("开发组"))
        assertEquals(DM_PROJECT_ID, view.landing("gone"))
        assertEquals("开发组", ProjectsView.EMPTY.landing("开发组"))
        assertEquals("HX-OA", view.workspaceOf("开发组"))
        assertEquals(null, view.workspaceOf(DM_PROJECT_ID))
    }
}
