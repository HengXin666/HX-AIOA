package com.hengxin.aioa.kit

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.IntSize
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 长按菜单的位置 (#888): 顶 / 底 / 左右靠边 / 比屏还高的气泡, 菜单都整块落在消息区里
class MessageMenuPlaceTest {
    private val host = IntSize(824, 1500)
    private val menu = IntSize(648, 260)
    private val m = 20f
    private val gap = 20f

    private fun inside(p: MenuPlace) {
        assertTrue(p.x >= m && p.x + menu.width <= host.width - m, "横向出界: $p")
        assertTrue(p.y >= m && p.y + menu.height <= host.height - m, "纵向出界: $p")
    }

    @Test fun 中间放上方() {
        val p = messageMenuPlace(Rect(100f, 700f, 500f, 800f), host, menu, m, gap)
        assertTrue(p.above); assertEquals(700f - 260f - 20f, p.y); inside(p)
    }

    @Test fun 靠顶放下方() {
        val p = messageMenuPlace(Rect(100f, 30f, 500f, 120f), host, menu, m, gap)
        assertTrue(!p.above); assertEquals(140f, p.y); inside(p)
    }

    @Test fun 靠底仍放上方() = inside(messageMenuPlace(Rect(100f, 1380f, 500f, 1480f), host, menu, m, gap))

    @Test fun 气泡比屏高_压进可见区() {
        inside(messageMenuPlace(Rect(100f, -400f, 500f, 1700f), host, menu, m, gap))
        inside(messageMenuPlace(Rect(100f, 100f, 500f, 1450f), host, menu, m, gap))
        inside(messageMenuPlace(Rect(100f, 200f, 500f, 1600f), host, menu, m, gap))
    }

    @Test fun 左右靠边() {
        inside(messageMenuPlace(Rect(0f, 700f, 60f, 800f), host, menu, m, gap))
        inside(messageMenuPlace(Rect(780f, 700f, 824f, 800f), host, menu, m, gap))
    }

    @Test fun 贴气泡那一侧() {
        assertEquals(100f, messageMenuPlace(Rect(100f, 700f, 500f, 800f), host, menu, m, gap).x)
        assertEquals(700f - 648f, messageMenuPlace(Rect(200f, 700f, 700f, 800f), host, menu, m, gap, end = true).x)
    }

    @Test fun 窄屏一行少放() {
        assertEquals(6, messageMenuCols(824f, 104f, 12f, 20f, 6))
        assertEquals(4, messageMenuCols(500f, 104f, 12f, 20f, 6))
        assertEquals(3, messageMenuCols(200f, 104f, 12f, 20f, 6))
    }
}
