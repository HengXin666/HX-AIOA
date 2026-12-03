package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.chat.ChatMeta
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 布局 v2 手机导航 (layouts-v2.md §2.5): 一个根 + 推入的页; 新加一处推入或跳转时在这里补 "进去 → 返回" 用例。 */
class BusNavTest {
    private fun path(vararg steps: (BusNav) -> BusNav): BusNav = steps.fold(BusNav()) { n, s -> s(n) }

    @Test
    fun 启动在总线根_返回交给系统() {
        assertTrue(BusNav().atRoot)
    }

    @Test
    fun 点站键_返回回总线() {
        val n = path({ it.push(BusPage.Resources) })
        assertEquals(BusPage.Resources, n.top)
        assertTrue(n.pop().atRoot)
    }

    @Test
    fun 站里再推入_逐级返回() {
        val n = path({ it.push(BusPage.Resources) }, { it.push(BusPage(BusPage.Kind.BOARD, "hxoa")) }, { it.push(BusPage(BusPage.Kind.GITHUB)) })
        assertEquals(listOf(BusPage.Kind.BOARD, BusPage.Kind.RESOURCES), generateSequence(n.pop()) { if (it.atRoot) null else it.pop() }.mapNotNull { it.top?.kind }.toList())
    }

    @Test
    fun 再点同一个站_不叠两层() {
        val n = path({ it.push(BusPage.Me) }, { it.push(BusPage.Me) })
        assertEquals(1, n.stack.size)
    }

    @Test
    fun 跳回栈里已有的页_截断不绕圈() {
        val n = path({ it.push(BusPage.People) }, { it.push(BusPage(BusPage.Kind.AGENTS)) }, { it.push(BusPage.People) })
        assertEquals(listOf(BusPage.People), n.stack)
    }

    @Test
    fun 我的直达子页与我的根_是两页() {
        val n = path({ it.push(BusPage.People) }, { it.push(BusPage(BusPage.Kind.ME, "SOURCES")) })
        assertEquals(BusPage.People, n.pop().top)
    }

    @Test
    fun 邀请链接_回到总线根() {
        val n = path({ it.push(BusPage.Resources) }, { it.push(BusPage(BusPage.Kind.GITHUB)) }).root()
        assertTrue(n.atRoot)
    }

    @Test
    fun 栈有上限_丢掉最早的() {
        var n = BusNav()
        repeat(20) { n = n.push(BusPage(BusPage.Kind.BOARD, "b$it")) }
        assertEquals(8, n.stack.size)
        assertEquals(BusPage(BusPage.Kind.BOARD, "b19"), n.top)
    }

    @Test
    fun 存取往返不变() {
        val n = path({ it.push(BusPage.Resources) }, { it.push(BusPage(BusPage.Kind.GITHUB, "o/r")) })
        val saved = with(BusNav.saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(n) }!!
        assertEquals(n, BusNav.saver.restore(saved))
    }

    private fun row(key: String, view: String? = null, unread: Int = 0, atMe: Boolean = false) =
        GroupRowData(key, ChatMeta(key, key, null, false, false, 0, null, emptyList(), 0, view = view), null, unread, atMe)

    @Test
    fun 镜头_对话排除来源_来源只要邮件与信息流() {
        val chat = row("ops")
        val mail = row("mail", view = "mail")
        val feed = row("gh", view = "feed")
        assertTrue(lensKeep(chat, Lens.TALK, BusFilter(), false, null))
        assertFalse(lensKeep(mail, Lens.TALK, BusFilter(), false, null))
        assertTrue(lensKeep(mail, Lens.SOURCE, BusFilter(), false, null))
        assertTrue(lensKeep(feed, Lens.SOURCE, BusFilter(), false, null))
        assertFalse(lensKeep(chat, Lens.SOURCE, BusFilter(), false, null))
    }

    @Test
    fun 镜头_运行中只要有活动的会话() {
        assertTrue(lensKeep(row("ops"), Lens.RUNNING, BusFilter(), true, null))
        assertFalse(lensKeep(row("ops"), Lens.RUNNING, BusFilter(), false, null))
    }

    @Test
    fun 过滤_未读_at我_标签叠加() {
        assertFalse(lensKeep(row("a"), Lens.ALL, BusFilter(unread = true), false, null))
        assertTrue(lensKeep(row("a", unread = 2), Lens.ALL, BusFilter(unread = true), false, null))
        assertFalse(lensKeep(row("a", unread = 2), Lens.ALL, BusFilter(atMe = true), false, null))
        assertTrue(lensKeep(row("a", atMe = true), Lens.ALL, BusFilter(atMe = true), false, null))
        assertFalse(lensKeep(row("a"), Lens.ALL, BusFilter(tag = "t"), false, setOf("b")))
        assertTrue(BusFilter(tag = "t").active)
    }
}
