// HX-UI: 无对应件。数据卡图表的补充形态 (refs/grok-cards.png 同一画法): 排行条 (名称 + 等宽数值 + 刻度条); 叠层柱用 Charts2.kt 的 StackBars。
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

private val RANK_BAR_H = 6.dp
private val RANK_SUB_MAX = 140.dp

/** 排行条的一项: fraction 是占最大项的比例 (0..1); tone 为空用整组的 accent (出错的项给 danger)。 */
data class RankItem(val label: String, val value: String, val fraction: Float, val sub: String = "", val tone: Color? = null)

/**
 * 排行条: 一项一行, 名称 (可带一行灰小字) + 右侧等宽数值 (unit 跟在数值后, 灰小字), 下面一条细刻度条 (按 fraction 亮格), 行间不画线;
 * 没有项时写 [empty]。
 */
@Composable
fun RankBars(items: List<RankItem>, accent: Color, modifier: Modifier = Modifier, ticks: Int = 40, unit: String = "", empty: String = EMPTY_TEXT) {
    val c = Aioa.colors
    val ink = chartInk()
    if (items.isEmpty()) {
        Text(empty, c.textSecondary, 12, modifier)
        return
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        items.forEachIndexed { i, it ->
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(it.label, c.text, 13, Modifier.weight(1f))
                    if (it.sub.isNotEmpty()) Text(it.sub, it.tone ?: c.textSecondary, 11, Modifier.widthIn(max = RANK_SUB_MAX))
                    Text(it.value, c.text, 12, weight = FontWeight.Medium)
                    if (unit.isNotEmpty()) Text(unit, c.textSecondary, 11)
                }
                TickMeter(listOf(TickPart(it.fraction.coerceIn(0f, 1f), ink.fix(it.tone ?: accent))), ticks = ticks, height = RANK_BAR_H, delayMs = i * 40)
            }
        }
    }
}
