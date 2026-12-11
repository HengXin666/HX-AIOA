// HX-UI: 无对应件。活动卡的件 (refs/activity-card.png): 分段刻度条 (已用按来源分色, 余量是暗刻度), 色点图例, 大读数, 等宽读数行。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

private const val PCT = 100
private val TICK_GAP = 2.dp
private val LEGEND_DOT = 7.dp

/** 刻度条的一段: fraction 是占整条的比例 (0..1), label 进图例。 */
data class TickPart(val fraction: Float, val color: Color, val label: String = "")

/** 读数: 小标签在上, 等宽数值在下。 */
data class Readout(val label: String, val value: String)

/**
 * 分段刻度条: 一排细竖格, 按 parts 依次上色 (同一个总量里的几个来源), 剩下的是暗格, 一眼看出还剩多少;
 * 深色时亮格用荧光柱。只有一段时就是带刻度的用量条; 细格用 gap = [STATUS_GAP], 与状态格同一密度。
 */
@Composable
fun TickMeter(parts: List<TickPart>, modifier: Modifier = Modifier, ticks: Int = 48, height: Dp = 22.dp, delayMs: Int = 0, gap: Dp = TICK_GAP) {
    val p = rememberReveal(delayMs, 900)
    val ink = chartInk()
    val empty = ink.track
    val neon = Aioa.tokens.dark
    Canvas(modifier.fillMaxWidth().height(height)) {
        val gap = gap.toPx()
        val w = (size.width - gap * (ticks - 1)) / ticks
        val r = CornerRadius(1.dp.toPx())
        // 每格属于哪一段: 按累计比例四舍五入到格, 小于一格的段至少占一格
        val owner = arrayOfNulls<Color>(ticks)
        var at = 0
        parts.forEach { part ->
            val n = (part.fraction.coerceIn(0f, 1f) * ticks).roundToInt().let { if (it == 0 && part.fraction > 0f) 1 else it }
            val col = ink.fix(part.color)
            repeat(n) { if (at < ticks) owner[at++] = col }
        }
        val shown = (ticks * p).toInt()
        for (i in 0 until ticks) {
            val o = Offset(i * (w + gap), 0f)
            val col = owner[i]?.takeIf { i < shown }
            if (col != null && neon) neonBar(o, Size(w, size.height), col, r)
            else drawRoundRect(col ?: empty, o, Size(w, size.height), r)
        }
    }
}

/** 刻度条下的图例: 色点 + 名称 + 等宽百分比, 一行排开。 */
@Composable
fun TickLegend(parts: List<TickPart>, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        parts.filter { it.label.isNotEmpty() }.forEach { part ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                androidx.compose.foundation.layout.Box(Modifier.size(LEGEND_DOT).clip(RoundedCornerShape(2.dp)).background(part.color))
                Text(part.label, c.textSecondary, 12)
                Text("${(part.fraction * PCT).roundToInt()}%", c.text, 12)
            }
        }
    }
}

/** 大读数: 小标签, 大数字 (细体) + 单位, 可接一行说明; 活动卡的 CPU / 内存 那种。tone 非空时数字按 [DataTone] 上语义色 (同数据卡)。 */
@Composable
fun BigReadout(label: String, value: String, modifier: Modifier = Modifier, unit: String = "", note: String = "", sizeSp: Int = BIG_NUMBER_SP, tone: DataTone? = null) {
    val c = Aioa.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, c.textSecondary, 11, weight = FontWeight.Medium)
        if (tone == null) BigNumber(value, unit, sizeSp)
        else BigNumber(value, unit, sizeSp, color = tone.color(), weight = FontWeight.Normal)
        if (note.isNotEmpty()) Text(note, c.textSecondary, 12)
    }
}

/** 读数行: 均分一行, 第一列靠左, 最后一列靠右, 数值等宽。 */
@Composable
fun Readouts(items: List<Readout>, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier.fillMaxWidth()) {
        items.forEachIndexed { i, r ->
            val end = i == items.lastIndex && items.size > 1
            Column(Modifier.weight(1f), horizontalAlignment = if (end) Alignment.End else Alignment.Start, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(r.label, c.textSecondary, 12)
                Text(r.value, c.text, 15)
            }
        }
    }
}
