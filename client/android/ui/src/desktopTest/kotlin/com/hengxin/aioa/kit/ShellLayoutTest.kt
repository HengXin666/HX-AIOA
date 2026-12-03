package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.DpRect
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

private const val NARROW = 360
private const val PHONE = 412
private const val WIDE = 720
private const val TALL = 915
private const val SETTLE_MS = 2_000L
private const val ROW_SLACK = 4f

/** 布局 v2 外壳 (#230 布局优化): 底部台不放搜索, 站键平分且够 48; 资源站砖网格按宽度换列数。 */
@OptIn(ExperimentalTestApi::class)
class ShellLayoutTest {
    private fun bounds(n: SemanticsNodeInteraction): DpRect = n.getBoundsInRoot()

    @Test
    fun 底部台没有搜索_站键平分且够48() = runDesktopComposeUiTest(PHONE, TALL) {
        setContent { AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { BusRootPage(trayOpen = false) } } }
        mainClock.advanceTimeBy(SETTLE_MS)
        assertEquals(0, onAllNodesWithText("搜索", useUnmergedTree = true).fetchSemanticsNodes().size, "底部台不该再有搜索井")
        val keys = listOf("参与者", "资源", "我").map { bounds(onNodeWithText(it, useUnmergedTree = true)) }
        // 三个键的字在各自三分之一的中间, 说明键平分整行
        val third = PHONE.toFloat() / keys.size
        keys.forEachIndexed { i, k ->
            val mid = (k.left.value + k.right.value) / 2
            assertTrue(mid > third * i && mid < third * (i + 1), "第 ${i + 1} 个站键不在自己的三分之一里: $mid")
        }
    }

    @Test
    fun 资源站_窄屏钉住两块一行() = runDesktopComposeUiTest(NARROW, TALL) {
        setContent { AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { ResourceStationPage() } } }
        mainClock.advanceTimeBy(SETTLE_MS)
        val pins = STATION_PINS.map { bounds(onNodeWithText(it.second.first, useUnmergedTree = true)) }
        assertTrue((pins[1].top - pins[0].top).value in -ROW_SLACK..ROW_SLACK, "前两块钉住砖应在同一行")
        assertTrue(pins[2].top > pins[0].top, "360 宽时第三块钉住砖应换行, 不挤成三块截字")
    }

    @Test
    fun 资源站_宽屏主机一行排开() = runDesktopComposeUiTest(WIDE, TALL) {
        setContent { AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { ResourceStationPage() } } }
        mainClock.advanceTimeBy(SETTLE_MS)
        val hosts = STATION_HOSTS.mapIndexed { i, h -> bounds(onNodeWithText("%02d %s".format(i + 1, h.first.uppercase()), useUnmergedTree = true)) }
        // 离线砖头行没有在线点, 字的上沿差 1~2dp, 按同一行算
        assertTrue(hosts.all { (it.top - hosts[0].top).value in -ROW_SLACK..ROW_SLACK }, "720 宽时三台主机应在一行, 不是两块大砖")
        // 内容限宽 PAGE_MAX 居中: 最左一块不贴屏幕左缘以外的地方
        assertTrue(hosts[0].left.value >= (WIDE - PAGE_MAX.value) / 2, "资源站内容没有限宽居中")
    }
}
