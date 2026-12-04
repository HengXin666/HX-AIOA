package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.kit.Island
import kotlin.test.Test
import kotlin.test.assertEquals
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

    @Test
    fun 云Agent_总线行推入_返回回总线() {
        val n = path({ it.push(BusPage.Cloud) })
        assertEquals(BusPage.Kind.CLOUD, n.top?.kind)
        assertTrue(n.pop().atRoot)
    }

    @Test
    fun 云Agent_从参与者或资源进_返回回站() {
        val p = path({ it.push(BusPage.People) }, { it.push(BusPage.Cloud) })
        assertEquals(BusPage.People, p.pop().top)
        val r = path({ it.push(BusPage.Resources) }, { it.push(BusPage.Cloud) })
        assertEquals(BusPage.Resources, r.pop().top)
    }

    @Test
    fun Agent任务_从参与者进_返回回参与者() {
        val n = path({ it.push(BusPage.People) }, { it.push(BusPage(BusPage.Kind.AGENTS)) })
        assertEquals(BusPage.People, n.pop().top)
    }

    @Test
    fun 看板_日常与服务器从资源进_返回回资源() {
        val n = path({ it.push(BusPage.Resources) }, { it.push(BusPage(BusPage.Kind.BOARD, com.hengxin.aioa.ui.BOARD_DAILY)) })
        assertEquals(BusPage.Resources, n.pop().top)
        val s = path({ it.push(BusPage.Resources) }, { it.push(BusPage(BusPage.Kind.BOARD, com.hengxin.aioa.ui.BOARD_SERVERS)) })
        assertEquals(BusPage.Kind.BOARD, s.top?.kind)
    }

    @Test
    fun 提醒去看板_日常回根_云Agent空间进云Agent页_其余进看板() {
        assertEquals(null, boardPage(com.hengxin.aioa.ui.BOARD_DAILY, false))
        assertEquals(BusPage.Cloud, boardPage("widgets:hengxin666.cloud-agent", true))
        assertEquals(BusPage(BusPage.Kind.BOARD, "widgets:todo"), boardPage("widgets:todo", false))
    }

    @Test
    fun 云Agent存取往返不变() {
        val n = path({ it.push(BusPage.People) }, { it.push(BusPage.Cloud) })
        val saved = with(BusNav.saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(n) }!!
        assertEquals(n, BusNav.saver.restore(saved))
    }

    @Test
    fun 云Agent行第二行_运行中优先_其次最近回复() {
        assertEquals("2 个运行中", cloudLine(CloudSummary(2, "好的")))
        assertEquals("好的", cloudLine(CloudSummary(0, "好的\n第二行")))
        assertEquals("账号与对话", cloudLine(CloudSummary()))
    }

    @Test
    fun 岛弹层_至多一个_再点同一个岛关上() {
        val none: Island? = null
        assertEquals(Island.Start, none.tap(Island.Start))
        assertEquals(null, Island.Start.tap(Island.Start))
        assertEquals(Island.Bell, Island.Start.tap(Island.Bell))
    }

    @Test
    fun 新建_服务端说能建项目才有新建项目() {
        assertEquals(listOf("新建群"), quickItems(false).map { it.label })
        assertEquals(listOf("新建群", "新建项目"), quickItems(true).map { it.label })
        assertEquals(null, Quick.NEW_PROJECT.dialog)
    }

    @Test
    fun 新建项目_推入_返回回首页() {
        val n = path({ it.push(BusPage(BusPage.Kind.NEW_PROJECT)) })
        assertEquals(BusPage.Kind.NEW_PROJECT, n.top?.kind)
        assertTrue(n.pop().atRoot)
        val saved = with(BusNav.saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(n) }!!
        assertEquals(n, BusNav.saver.restore(saved))
    }

    @Test
    fun 项目设置_从切换弹层长按进_返回回首页() {
        val n = path({ it.push(BusPage(BusPage.Kind.PROJECT, "j:dev")) })
        assertEquals(BusPage.Kind.PROJECT, n.top?.kind)
        assertEquals("j:dev", n.top?.arg)
        assertTrue(n.pop().atRoot)
    }

    @Test
    fun 项目设置存取往返不变() {
        val n = path({ it.push(BusPage(BusPage.Kind.PROJECT, "j:dev")) })
        val saved = with(BusNav.saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(n) }!!
        assertEquals(n, BusNav.saver.restore(saved))
    }

    @Test
    fun 顶左日期_今天_昨天_本周_更早写月日() {
        val zone = java.time.ZoneId.of("Asia/Shanghai")
        // 2026-12-03 是星期四
        val now = java.time.ZonedDateTime.of(2026, 12, 3, 23, 0, 0, 0, zone).toInstant().toEpochMilli()
        fun at(m: Int, d: Int) = java.time.ZonedDateTime.of(2026, m, d, 9, 0, 0, 0, zone).toInstant().toEpochMilli()
        assertEquals("今天", dayLabel(at(12, 3), now, zone))
        assertEquals("昨天", dayLabel(at(12, 2), now, zone))
        assertEquals("本周", dayLabel(at(11, 30), now, zone))
        assertEquals("11/29", dayLabel(at(11, 29), now, zone))
        assertEquals("10/26", dayLabel(at(10, 26), now, zone))
    }
}
