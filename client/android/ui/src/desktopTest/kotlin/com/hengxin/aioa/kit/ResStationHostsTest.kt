package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertTrue

private const val PHONE_W = 412
private const val PHONE_H = 915
private val MIN_TILE = 100.dp

/** 资源站主机砖与钉住砖: 每块砖外套着长按菜单, 一行里每块都要分到宽度, 不能只剩第一块 (控制台只显示第一台主机)。 */
@OptIn(ExperimentalTestApi::class)
class ResStationHostsTest {
    @Test
    fun 多台主机_每块砖都看得见() = runDesktopComposeUiTest(PHONE_W, PHONE_H) {
        setContent { AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { ResourceStationPage() } } }
        mainClock.advanceTimeBy(2_000)
        val titles = STATION_HOSTS.mapIndexed { i, h -> "%02d %s".format(i + 1, h.first.uppercase()) } + STATION_PINS.map { it.second.first }
        titles.forEach { t ->
            val node = onNodeWithText(t, useUnmergedTree = true)
            val w = node.getBoundsInRoot().let { it.right - it.left }
            assertTrue(w > 0.dp, "$t 宽度为 0, 被同一行第一块挤没了")
        }
        val vps = onNodeWithText("02 VPS", useUnmergedTree = true).getBoundsInRoot()
        assertTrue(vps.right - vps.left >= MIN_TILE / 2, "02 VPS 太窄: ${vps.right - vps.left}")
    }
}
