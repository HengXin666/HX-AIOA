package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 热力格 (#1196, 与 Web kit/heat.tsx 同名同义, tone Default 用图表绿): 一天一格, 一周一列周一在上 (HX-UI HeatCells),
// 按当段最大值分 4 档 (同协议 heatLevel), 高亮一格 (默认最后一格, 如今天); 少于 30 周铺满宽度, 一整年按固定格宽横向滚动并滚到最近
const val KIT_HEAT_ROWS = 7
const val KIT_HEAT_LEVELS = 4
// 第一列前补位的格子: 不画
const val KIT_HEAT_PAD = -1
private const val WIDE_WEEKS = 30
private const val TITLE_SP = 14
private const val NOTE_SP = 12
private val STEP = 13.dp

/** 一格的档位: 0 不亮, 其余按 max 分到 1..4 (向上取整), 同协议 heatLevel。 */
fun kitHeatLevel(v: Float, max: Float): Int = if (v <= 0f || max <= 0f) 0 else kotlin.math.ceil(v * KIT_HEAT_LEVELS / max).toInt().coerceIn(1, KIT_HEAT_LEVELS)

/** start (YYYY-MM-DD) 是星期几, 周一为 0; 解析不了按 0 (commonMain 没有日期库, 按公历算从 1970-01-01 起的天数)。 */
fun kitHeatPad(start: String): Int {
    val p = start.split('-').mapNotNull { it.toIntOrNull() }
    if (p.size != 3) return 0
    val y = if (p[1] <= 2) p[0] - 1 else p[0]
    val era = (if (y >= 0) y else y - 399) / 400
    val yoe = y - era * 400
    val mp = (p[1] + 9) % 12
    val doy = (153 * mp + 2) / 5 + p[2] - 1
    val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    val days = era * 146097L + doe - 719468
    // 1970-01-01 是周四 (周一为 0 时是 3)
    return (((days + 3) % 7 + 7) % 7).toInt()
}

/** 按列排好的档位: 前面补 KIT_HEAT_PAD 对齐星期。 */
fun kitHeatLevels(start: String, values: List<Float>): List<Int> {
    val max = values.maxOrNull() ?: 0f
    return List(kitHeatPad(start)) { KIT_HEAT_PAD } + values.map { kitHeatLevel(it, max) }
}

@Composable
fun KitHeat(
    start: String,
    values: List<Float>,
    modifier: Modifier = Modifier,
    title: String? = null,
    value: String? = null,
    note: String? = null,
    tone: KitTone = KitTone.Default,
    focus: Int? = null,
    empty: String? = null,
) {
    val c = Aioa.colors
    if (values.isEmpty()) {
        KitQuiet(empty ?: "这段时间没有数据", modifier)
        return
    }
    val color = if (tone == KitTone.Default) chartPalette().green else tone.color(c.accent)
    val levels = kitHeatLevels(start, values)
    val pad = levels.size - values.size
    val hi = (focus ?: values.lastIndex).let { if (it < 0) -1 else it + pad }
    val cols = (levels.size + KIT_HEAT_ROWS - 1) / KIT_HEAT_ROWS
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null || value != null) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(title.orEmpty(), c.text, TITLE_SP, weight = FontWeight.Medium)
                value?.let { Text(it, c.text, TITLE_SP, weight = FontWeight.SemiBold) }
            }
        }
        if (cols <= WIDE_WEEKS) HeatCells(levels, KIT_HEAT_ROWS, color, Modifier.fillMaxWidth(), highlight = hi)
        else {
            val scroll = rememberScrollState()
            LaunchedEffect(cols) { scroll.scrollTo(scroll.maxValue) }
            Row(Modifier.fillMaxWidth().horizontalScroll(scroll)) { HeatCells(levels, KIT_HEAT_ROWS, color, Modifier.width(STEP * cols), highlight = hi) }
        }
        // 图例靠右一行, 说明在下面可换行 (事实与回填进度放一行会被截断)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { HeatScale(color) }
        note?.let { Paragraph(it, c.textSecondary, NOTE_SP) }
    }
}
