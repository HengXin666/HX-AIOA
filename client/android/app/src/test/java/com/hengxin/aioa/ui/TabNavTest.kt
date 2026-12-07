package com.hengxin.aioa.ui

import com.hengxin.aioa.ui.groupinfo.GsPage
import com.hengxin.aioa.ui.groupinfo.GsStack
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 返回路径的约定; 新加一处跨栏跳转时, 在这里补一条它的 "进去 → 返回" 用例。 */
class TabNavTest {
    private fun path(vararg steps: (TabNav) -> TabNav): TabNav = steps.fold(TabNav()) { n, s -> s(n) }
    private val GRANT = com.hengxin.aioa.proto.CtxGrant("ctx_1", "Codex", "u1", com.hengxin.aioa.proto.CtxScope.Room("c1"), emptyList(), emptyList(), prefix = "hxc_ab", created = 0, expires = 1)

    @Test
    fun 启动在总览_返回交给系统() {
        assertFalse(TabNav().canBack)
    }

    @Test
    fun 点底部栏_返回回总览() {
        val n = path({ it.select(Tab.ME) })
        assertTrue(n.canBack)
        assertEquals(TabNav(Tab.OVERVIEW), n.back())
    }

    @Test
    fun 我的跳工作台_返回回我的() {
        val n = path({ it.select(Tab.ME) }, { it.go(Tab.RESOURCES) })
        assertEquals(Tab.ME, n.back().tab)
        assertEquals(Tab.OVERVIEW, n.back().back().tab)
    }

    @Test
    fun 消息横幅从资源进群_退出群后回资源() {
        val n = path({ it.select(Tab.RESOURCES) }, { it.go(Tab.CHAT) })
        assertEquals(Tab.RESOURCES, n.back().tab)
    }

    @Test
    fun 总览卡片跳走_返回回总览且不再有路径() {
        val n = path({ it.go(Tab.AGENT) }).back()
        assertEquals(TabNav(Tab.OVERVIEW), n)
        assertFalse(n.canBack)
    }

    @Test
    fun 连跳两层_逐级返回() {
        val n = path({ it.select(Tab.ME) }, { it.go(Tab.RESOURCES) }, { it.go(Tab.CHAT) })
        assertEquals(listOf(Tab.RESOURCES, Tab.ME, Tab.OVERVIEW), generateSequence(n.back()) { if (it.tab == Tab.OVERVIEW) null else it.back() }.map { it.tab }.toList())
    }

    @Test
    fun 跳回路径上的栏_截断不绕圈() {
        val n = path({ it.select(Tab.ME) }, { it.go(Tab.RESOURCES) }, { it.go(Tab.ME) })
        assertEquals(TabNav(Tab.ME), n)
    }

    @Test
    fun 跳到当前栏_不记路径() {
        val n = path({ it.select(Tab.CHAT) }, { it.go(Tab.CHAT) })
        assertEquals(TabNav(Tab.CHAT), n)
    }

    @Test
    fun 换栏清空路径() {
        val n = path({ it.select(Tab.ME) }, { it.go(Tab.RESOURCES) }, { it.select(Tab.AGENT) })
        assertEquals(TabNav(Tab.AGENT), n)
    }

    // 新外壳 (#121): 侧栏进 "我的" 或某个群是 go, 返回回到打开侧栏时所在的栏
    @Test
    fun 侧栏进我的_返回原栏() {
        val n = path({ it.select(Tab.RESOURCES) }, { it.go(Tab.ME) })
        assertEquals(TabNav(Tab.RESOURCES), n.back())
    }

    @Test
    fun 侧栏进最近会话_返回原栏() {
        val n = path({ it.select(Tab.AGENT) }, { it.go(Tab.CHAT) })
        assertEquals(TabNav(Tab.AGENT), n.back())
    }

    // 共享 (#204): 共享面板是弹层不换栏; 邀请横幅进自己的通知群, 返回回原来的栏
    @Test
    fun 共享邀请横幅进通知群_返回原栏() {
        val n = path({ it.select(Tab.RESOURCES) }, { it.go(Tab.CHAT) })
        assertEquals(TabNav(Tab.RESOURCES), n.back())
        assertFalse(n.back().back().canBack)
    }

    // 群聊设置的子页 (#137): 成员 → Agent 设置逐级返回, 退到根交给外层 (群会话)
    @Test
    fun 群设置子页_逐级返回到根() {
        val s = GsStack().push(GsPage.Members()).push(GsPage.Agent("k1"))
        assertEquals(GsPage.Agent("k1"), s.top)
        assertEquals(GsPage.Members(), s.pop().top)
        assertFalse(s.pop().pop().canBack)
    }

    // 群资料 "我的本地 Agent" (#474): 颁发成功换成结果页, 关掉结果回群聊设置, 不回填好的表单
    @Test
    fun 群设置颁发结果_返回回群设置() {
        val s = GsStack().push(GsPage.CtxIssue).issued(GsPage.CtxIssued(com.hengxin.aioa.proto.CtxGrantIssued(GRANT, "hxc_x", "")))
        assertTrue(s.top is GsPage.CtxIssued)
        assertFalse(s.pop().canBack)
    }

    @Test
    fun 群设置重复点同一子页_不叠两层() {
        val s = GsStack().push(GsPage.Search).push(GsPage.Search)
        assertEquals(1, s.pages.size)
    }

    // 会话页 v2 (#136): 资料卡 "发消息" 打开单聊仍在消息栏, 不多记一层, 返回还是回原来的栏
    @Test
    fun 资料卡开单聊_返回原栏() {
        val n = path({ it.select(Tab.AGENT) }, { it.go(Tab.CHAT) }, { it.go(Tab.CHAT) })
        assertEquals(TabNav(Tab.AGENT), n.back())
    }

    // 新外壳 (#121): 插件空间直接在顶部标签与侧栏里, 选中后是总览栏的看板, 返回先回日常
    @Test
    fun 顶部标签列出插件空间_顺序固定() {
        val spaces = listOf(com.hengxin.aioa.kit.Space("hengxin666.todo", "点子待办", origin = "hengxin666.todo"), com.hengxin.aioa.kit.Space("hxoa", "HX OA"))
        val ids = homeTabs(spaces, 0).map { it.id }
        assertEquals(listOf(BOARD_DAILY, Tab.CHAT.name, Tab.AGENT.name, Tab.RESOURCES.name, "hengxin666.todo", "hxoa"), ids)
        assertTrue(homeTabs(spaces, 0).filter { it.id in setOf("hengxin666.todo", "hxoa") }.all { it.plugin != null })
    }

    @Test
    fun 选中的标签_看板没了回日常() {
        val spaces = listOf(com.hengxin.aioa.kit.Space("hxoa", "HX OA"))
        assertEquals("hxoa", homeSelected(Tab.OVERVIEW, "hxoa", spaces))
        assertEquals(BOARD_DAILY, homeSelected(Tab.OVERVIEW, "gone", spaces))
        assertEquals(Tab.CHAT.name, homeSelected(Tab.CHAT, "hxoa", spaces))
    }

    // 插槽 app.page (#214): 我的 → 插件 → 插件页面是 PluginsPage 里状态切的子页 (自己挂 BackHandler 退回插件列表), 不动栏的路径
    @Test
    fun 侧栏进我的插件页面_子页返回不改栏() {
        val n = path({ it.select(Tab.RESOURCES) }, { it.go(Tab.ME) })
        assertEquals(Tab.ME, n.tab)
        assertEquals(TabNav(Tab.RESOURCES), n.back())
    }

    // 我 → 外接令牌 (#311): 颁发 / 过滤器编辑叠一层, 返回退一级; 颁发结果关掉直接回列表, 不回填好的表单
    @Test
    fun 外接令牌_颁发结果返回回列表() {
        val g = com.hengxin.aioa.proto.CtxGrant("ctx_1", "Codex", "u1", com.hengxin.aioa.proto.CtxScope.Room("g1"), emptyList(), emptyList(), prefix = "hxc_ab", created = 0, expires = 1)
        val n = com.hengxin.aioa.ui.ctx.CtxNav().push(com.hengxin.aioa.ui.ctx.CtxView.Issue)
        assertTrue(n.canBack)
        val done = n.issued(com.hengxin.aioa.ui.ctx.CtxView.Issued(com.hengxin.aioa.proto.CtxGrantIssued(g, "hxc_x", "")))
        assertEquals(1, done.stack.size)
        assertFalse(done.pop().canBack)
    }

    @Test
    fun 外接令牌_过滤器编辑逐级返回_换页签清空() {
        val n = com.hengxin.aioa.ui.ctx.CtxNav().select(com.hengxin.aioa.ui.ctx.CtxTab.FILTERS).push(com.hengxin.aioa.ui.ctx.CtxView.Filter("f1"))
        assertEquals(com.hengxin.aioa.ui.ctx.CtxView.Filter("f1"), n.top)
        assertEquals(n, n.push(com.hengxin.aioa.ui.ctx.CtxView.Filter("f1")))
        assertFalse(n.pop().canBack)
        assertEquals(com.hengxin.aioa.ui.ctx.CtxTab.FILTERS, n.pop().tab)
        assertFalse(n.select(com.hengxin.aioa.ui.ctx.CtxTab.TOKENS).canBack)
    }

    // 推送引导 (#322): 首次连上弹一次, 返回 = 跳过, 记为看过; 我 → 系统 再开, 返回只关弹层
    @Test
    fun 推送引导_首连弹出_返回后不再弹() {
        val shown = com.hengxin.aioa.kit.PushGuideState(seen = false).onOnline()
        assertTrue(shown.open)
        val back = shown.close()
        assertFalse(back.open)
        assertFalse(back.onOnline().open)
    }

    @Test
    fun 推送引导_从我再开_返回回系统页() {
        val again = com.hengxin.aioa.kit.PushGuideState(seen = true).reopen()
        assertTrue(again.open)
        assertEquals(com.hengxin.aioa.kit.PushGuideState(seen = true), again.close())
    }
}
