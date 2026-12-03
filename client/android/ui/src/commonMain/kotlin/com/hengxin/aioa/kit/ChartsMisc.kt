// HX-UI: 无对应件。数据卡图表的补充形态 (refs/grok-cards.png 同一画法): 叠层柱 (总量里含一部分, 只亮当前柱), 排行条 (名称 + 等宽数值 + 刻度条)。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt

private const val STACK_MUTED = 0.38f
// 柱里 "其中一部分" 再淡一档, 当前柱与其余柱同比例
private const val STACK_PART = 0.5f
private const val STACK_BAR_W = 0.62f
private const val STACK_LABEL_SP = 10
private const val STACK_FAINT = 0.10f
private val STACK_TICK_ROW = 16.dp
private val STACK_HEAD = 14.dp
private val RANK_BAR_H = 6.dp
private val RANK_SUB_MAX = 140.dp

/** 排行条的一项: fraction 是占最大项的比例 (0..1); tone 为空用整组的 accent (出错的项给 danger)。 */
data class RankItem(val label: String, val value: String, val fraction: Float, val sub: String = "", val tone: Color? = null)

private fun DrawScope.stackLabel(tm: TextMeasurer, s: String, x: Float, y: Float, color: Color, bold: Boolean) {
    val r = tm.measure(s, TextStyle(fontSize = STACK_LABEL_SP.sp, color = color, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal, fontFeatureSettings = "tnum"))
    val left = (x - r.size.width / 2f).coerceIn(0f, (size.width - r.size.width).coerceAtLeast(0f))
    drawText(r, topLeft = Offset(left, y - r.size.height / 2f))
}

/**
 * 叠层柱: 每根柱是一个时段的总量, 柱底浅一档的是其中一部分 (如缓存命中); 其余柱压暗, 只亮 current 并在头上标值 (深色是荧光柱);
 * labels 与柱一一对应, 空串不画, 当前刻度加亮。parts 比 values 短时缺的当 0。
 */
@Composable
fun StackBars(
    values: List<Float>,
    parts: List<Float>,
    accent: Color,
    modifier: Modifier = Modifier,
    current: Int = values.lastIndex,
    labels: List<String> = emptyList(),
    fmt: (Float) -> String = { it.roundToInt().toString() },
    height: Dp = DATA_CHART_H,
    delayMs: Int = 0,
) {
    if (values.isEmpty()) return
    val c = Aioa.colors
    val tm = rememberTextMeasurer()
    val neon = Aioa.tokens.dark
    val p = rememberReveal(delayMs)
    val top = values.max().takeIf { it > 0f } ?: 1f
    val faint = c.text.copy(alpha = STACK_FAINT)
    Canvas(modifier.fillMaxWidth().height(height + if (labels.isEmpty()) 0.dp else STACK_TICK_ROW)) {
        val h = height.toPx()
        val t0 = STACK_HEAD.toPx()
        val slot = size.width / values.size
        val bw = slot * STACK_BAR_W
        val r = CornerRadius(2.dp.toPx())
        drawLine(faint, Offset(0f, h), Offset(size.width, h), 1f)
        values.forEachIndexed { i, v ->
            val now = i == current
            val x = i * slot + (slot - bw) / 2
            val full = (h - t0) * (v.coerceAtLeast(0f) / top) * p
            val part = (h - t0) * (parts.getOrElse(i) { 0f }.coerceIn(0f, v.coerceAtLeast(0f)) / top) * p
            val strong = if (now) accent else accent.copy(alpha = STACK_MUTED)
            val sz = Size(bw, full.coerceAtLeast(1f))
            if (now && neon) neonBar(Offset(x, h - sz.height), sz, accent, r) else drawRoundRect(strong, Offset(x, h - sz.height), sz, r)
            if (part > 0f) drawRoundRect(strong.copy(alpha = strong.alpha * STACK_PART), Offset(x, h - part), Size(bw, part), r)
            labels.getOrNull(i)?.takeIf { it.isNotEmpty() }?.let { s ->
                stackLabel(tm, s, i * slot + slot / 2, h + 9.dp.toPx(), if (now) c.text else c.textSecondary, now)
            }
        }
        values.getOrNull(current)?.let { v ->
            if (p >= 1f) stackLabel(tm, fmt(v), current * slot + slot / 2, h - (h - t0) * (v.coerceAtLeast(0f) / top) - 8.dp.toPx(), c.text, true)
        }
    }
}

/** 排行条: 一项一行, 名称 (可带一行灰小字) + 右侧等宽数值, 下面一条细刻度条 (按 fraction 亮格), 行间不画线。 */
@Composable
fun RankBars(items: List<RankItem>, accent: Color, modifier: Modifier = Modifier, ticks: Int = 40) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        items.forEachIndexed { i, it ->
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(it.label, c.text, 13, Modifier.weight(1f))
                    if (it.sub.isNotEmpty()) Text(it.sub, it.tone ?: c.textSecondary, 11, Modifier.widthIn(max = RANK_SUB_MAX))
                    Text(it.value, c.text, 12, weight = FontWeight.Medium)
                }
                TickMeter(listOf(TickPart(it.fraction.coerceIn(0f, 1f), it.tone ?: accent)), ticks = ticks, height = RANK_BAR_H, delayMs = i * 40)
            }
        }
    }
}
