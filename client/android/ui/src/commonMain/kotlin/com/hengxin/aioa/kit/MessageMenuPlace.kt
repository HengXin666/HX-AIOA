package com.hengxin.aioa.kit

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.IntSize
import com.hengxin.hxui.*

/** 长按菜单放哪 (#888): 左上角与是否在气泡上方 (决定入场动画从哪边长出)。 */
data class MenuPlace(val x: Float, val y: Float, val above: Boolean)

/**
 * 长按菜单的位置 (#888): 先放气泡上方, 放不下放下方, 两边都放不下 (气泡很高或贴着上下边) 就放空间大的那边并压进可见区;
 * 横向贴气泡那一侧 (#999 评审, 对标 Telegram): 别人的与气泡左缘对齐, end (自己发的) 与右缘对齐, 压进左右边距。结果整块落在 host (消息列表区, 不含标题栏与输入栏) 里, 留 margin, 不出屏也不被输入栏盖住。
 * host 比菜单还小时贴着左上边距。
 */
fun messageMenuPlace(anchor: Rect, host: IntSize, menu: IntSize, margin: Float, gap: Float, end: Boolean = false): MenuPlace {
    val maxY = (host.height - menu.height - margin).coerceAtLeast(margin)
    val maxX = (host.width - menu.width - margin).coerceAtLeast(margin)
    val x = (if (end) anchor.right - menu.width else anchor.left).coerceIn(margin, maxX)
    val up = anchor.top - menu.height - gap
    val down = anchor.bottom + gap
    return when {
        up >= margin -> MenuPlace(x, up, true)
        down + menu.height <= host.height - margin -> MenuPlace(x, down, false)
        // 都放不下: 上方空间多就贴上边, 否则贴下边, 盖住一部分气泡
        anchor.top > host.height - anchor.bottom -> MenuPlace(x, margin, true)
        else -> MenuPlace(x, maxY, false)
    }
}

/** 一行放几项 (#888): 最多 max 项, 窄屏按可用宽度少放, 至少 min 项 (再少就多一行)。 */
fun messageMenuCols(hostWidth: Float, item: Float, padding: Float, margin: Float, max: Int, min: Int = MENU_COLS_MIN): Int {
    if (item <= 0f) return max
    val fit = ((hostWidth - 2 * margin - 2 * padding) / item).toInt()
    return fit.coerceIn(min, max)
}

const val MENU_COLS_MIN = 3
