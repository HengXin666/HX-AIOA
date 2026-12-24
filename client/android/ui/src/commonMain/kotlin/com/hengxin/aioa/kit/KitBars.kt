package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

// 柱状图 (#1259, 与 Web kit/bars.tsx 同名同义, tone Default 用主色 Primary): 一个系列时高亮一格 (默认最后一格) 别的变淡, 可带均值虚线 (HX-UI FocusBars);
// 多个系列堆叠带图例 (StackBars); 横轴只标头, 中, 尾三格
private const val TITLE_SP = 14
private const val NOTE_SP = 12
private const val TENTH = 10f

/** 一个系列: tone 为 Default 时用主色。 */
data class KitBarSeries(val label: String, val values: List<Float>, val tone: KitTone = KitTone.Default)

/** 横轴只留头, 中, 尾三格的标签, 其余空串 (窄图放不下每格一个)。 */
fun kitBarTicks(labels: List<String>): List<String> {
    val keep = setOf(0, labels.lastIndex / 2, labels.lastIndex)
    return labels.mapIndexed { i, s -> if (i in keep) s else "" }
}

private fun oneDecimal(v: Float): String {
    val r = (v * TENTH).roundToInt() / TENTH
    return if (r == r.roundToInt().toFloat()) r.roundToInt().toString() else r.toString()
}

@Composable
fun KitBars(
    labels: List<String>,
    series: List<KitBarSeries>,
    modifier: Modifier = Modifier,
    title: String? = null,
    value: String? = null,
    note: String? = null,
    avg: Float? = null,
    focus: Int? = null,
    empty: String? = null,
    line: KitBarSeries? = null,
) {
    val c = Aioa.colors
    if (labels.isEmpty() || series.isEmpty()) {
        KitQuiet(empty ?: "这段时间没有数据", modifier)
        return
    }
    val colors: List<Color> = series.map { (if (it.tone == KitTone.Default) KitTone.Primary else it.tone).color(c.accent) }
    val ticks = kitBarTicks(labels)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null || value != null) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(title.orEmpty(), c.text, TITLE_SP, weight = FontWeight.Medium)
                value?.let { Text(it, c.text, TITLE_SP, weight = FontWeight.SemiBold) }
            }
        }
        val at = focus ?: labels.lastIndex
        if (line != null) {
            // 双轴 (#1300, 同 Web KitCombo): 柱只占下半截按自己的最大值, 线用左轴; 按住看这一格各系列的数
            val bars = series.mapIndexed { k, s -> ComboSeries(s.label, s.values, colors[k], ComboKind.BAR) }
            val ln = ComboSeries(line.label, line.values, (if (line.tone == KitTone.Default) KitTone.Primary else line.tone).color(c.accent))
            ComboChart(labels, bars + ln, ticks = listOf(0, labels.lastIndex / 2, labels.lastIndex), tipLabel = { labels.getOrElse(it) { "" } }, tipValue = { _, v -> oneDecimal(v) })
        } else if (series.size == 1) {
            val s = series[0]
            FocusBars(s.values, colors[0], current = at, labels = ticks, target = avg?.takeIf { it > 0f }, fmt = ::oneDecimal)
        } else {
            StackBars(labels.indices.map { i -> series.map { it.values.getOrElse(i) { 0f } } }, colors, current = at, labels = ticks, legend = series.map { "${it.label} ${oneDecimal(it.values.sum())}" }, fmt = ::oneDecimal)
        }
        note?.let { Text(it, c.textSecondary, NOTE_SP) }
    }
}
