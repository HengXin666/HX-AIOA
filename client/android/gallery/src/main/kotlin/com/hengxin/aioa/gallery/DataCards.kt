package com.hengxin.aioa.gallery

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import com.hengxin.aioa.kit.SquircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxUi
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text

// 数据卡试样, 照 Grok 卡逐项复刻 (refs/grok-cards.png): 图不靠曲线起伏好看, 靠 "语义结构":
// 现在线把过去 (灰实线) 和计划 (强调色虚线) 分开, 目标端点空心环, 区间色块带标签, 轴上直接标注 avg 与当前值, 当前刻度加亮。
// 数据平也好看。定稿后搬进 ui/。

private const val TINT = 0.18f
private const val FILL = 0.14f
private const val MUTED = 0.38f
private val CARD_R = 20.dp
private val CHART_W = 148.dp
private val CHART_H = 64.dp

@Composable
private fun hx() = if (Aioa.tokens.dark) HxUi.dark else HxUi.light

@Composable
fun DataCardsDemo() {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().clip(SquircleShape(24.dp)).background(c.surface).padding(horizontal = 12.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // 平数据: 30 天价格几乎不动, 仍有结构可看
        GrokCard("tag", "AirPods Pro 2", "30 天 · 目标价", hx().chart3, "1,299", "元", "↓ 4%", c.success, "距目标 100 · 史低 1,199") {
            PlanChart(listOf(1349f, 1349f, 1349f, 1349f, 1329f, 1329f, 1329f, 1329f, 1299f, 1299f, 1299f), target = 1199f, band = 0.62f..0.82f, bandLabel = "双十二", it)
        }
        GrokCard("cpu", "nas-01 CPU", "今天 · %", hx().info, "36", "%", "↑ 57%", hx().info, "高于均值 21 · 02 点后空闲") {
            PriceChart(listOf(12f, 10f, 9f, 9f, 11f, 18f, 24f, 22f, 19f, 21f, 26f, 30f, 28f, 33f, 36f), avg = 21f, it)
        }
        GrokCard("shield-check", "备份成功率", "7 天 · %", hx().chart5, "81", "%", "↑ 6 pts", c.success, "7 天里 4 天达标") {
            WeekBars(listOf(72f, 83f, 70f, 90f, 86f, 79f, 86f), target = 80f, it)
        }
    }
}

/** Grok 卡: 黑卡, 头行 (线性图标 + 名称 | 范围说明 + chevron), 左大数字, 右图。 */
@Composable
private fun GrokCard(icon: String, title: String, meta: String, accent: Color, value: String, unit: String, delta: String, deltaTone: Color, caption: String, chart: @Composable (Color) -> Unit) {
    val c = Aioa.colors
    Column(
        Modifier.fillMaxWidth().clip(SquircleShape(CARD_R)).background(c.background).border(0.5.dp, c.text.copy(alpha = 0.06f), SquircleShape(CARD_R)).padding(start = 18.dp, end = 14.dp, top = 16.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(icon, accent, 15.dp)
            Text(title, c.text.copy(alpha = 0.88f), 14)
            Spacer(Modifier.weight(1f))
            Text(meta, c.textSecondary, 12)
            Icon("chevron-right", c.textSecondary.copy(alpha = 0.6f), 14.dp)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(value, c.text, 32, weight = FontWeight.Light)
                        Text(unit, c.textSecondary, 13, Modifier.padding(bottom = 5.dp))
                    }
                    Text(delta, deltaTone, 11, Modifier.clip(SquircleShape(6.dp)).background(deltaTone.copy(alpha = TINT)).padding(horizontal = 6.dp, vertical = 3.dp), weight = FontWeight.Medium)
                }
                Text(caption, c.textSecondary, 12)
            }
            Column(Modifier.width(CHART_W)) { chart(accent) }
        }
    }
}

private class Ink(val line: Color, val faint: Color, val text: Color, val strong: Color, val tm: TextMeasurer)

@Composable
private fun ink(): Ink {
    val c = Aioa.colors
    return Ink(c.textSecondary.copy(alpha = 0.55f), c.text.copy(alpha = 0.10f), c.textSecondary, c.text, rememberTextMeasurer())
}

private fun DrawScope.label(ink: Ink, s: String, x: Float, y: Float, color: Color = ink.text, bold: Boolean = false, alignRight: Boolean = false) {
    val r = ink.tm.measure(s, TextStyle(fontSize = 10.sp, color = color, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal, fontFeatureSettings = "tnum"))
    drawText(r, topLeft = Offset(if (alignRight) x - r.size.width else x, y - r.size.height / 2f))
}

private val DASH = PathEffect.dashPathEffect(floatArrayOf(3f, 4f))

/** 计划图: 过去灰阶梯, 现在点空心环, 未来强调色虚线走向目标, 区间色块。 */
@Composable
private fun PlanChart(past: List<Float>, target: Float, band: ClosedFloatingPointRange<Float>, bandLabel: String, accent: Color) {
    val k = ink()
    Canvas(Modifier.fillMaxWidth().height(CHART_H + 16.dp)) {
        val axisW = 30.dp.toPx(); val w = size.width - axisW; val h = CHART_H.toPx(); val top = 4.dp.toPx()
        val lo = target - 40f; val hi = past.max() + 20f
        fun y(v: Float) = top + (hi - v) / (hi - lo) * (h - top)
        val nowX = w * 0.55f; val step = nowX / (past.size - 1)
        listOf(hi, lo).forEach { drawLine(k.faint, Offset(0f, y(it)), Offset(w, y(it)), 1f) }
        drawRect(accent.copy(alpha = FILL), Offset(w * band.start, top), Size(w * (band.endInclusive - band.start), h - top))
        label(k, bandLabel, w * band.start + 4.dp.toPx(), y(lo) - 8.dp.toPx(), accent)
        val p = Path().apply { moveTo(0f, y(past[0])); past.forEachIndexed { i, v -> if (i > 0) { lineTo(i * step, y(past[i - 1])); lineTo(i * step, y(v)) } } }
        drawPath(p, k.line, style = Stroke(1.5f.dp.toPx()))
        drawLine(k.faint, Offset(nowX, top), Offset(nowX, h), 1f)
        val now = Offset(nowX, y(past.last()))
        drawLine(k.line, now, Offset(w, now.y), 1f, pathEffect = DASH)
        val f = Path().apply { moveTo(now.x, now.y); lineTo(w * band.start, now.y); lineTo(w * band.endInclusive, y(target)); lineTo(w, y(target)) }
        drawPath(f, accent, style = Stroke(1.5f.dp.toPx(), pathEffect = DASH))
        drawCircle(k.strong, 3.dp.toPx(), now); drawCircle(k.line, 7.dp.toPx(), now, style = Stroke(1f))
        drawCircle(accent, 3.5f.dp.toPx(), Offset(w, y(target)), style = Stroke(1.5f.dp.toPx()))
        val ax = size.width
        label(k, hi.toInt().toString(), ax, y(hi), alignRight = true)
        label(k, past.last().toInt().toString(), ax, now.y, k.strong, alignRight = true)
        label(k, target.toInt().toString(), ax, y(target) + 10.dp.toPx(), accent, alignRight = true)
        val by = h + 9.dp.toPx()
        label(k, "11/02", 0f, by); label(k, "今天", nowX - 9.dp.toPx(), by, k.strong, bold = true); label(k, "12/12", w - 24.dp.toPx(), by)
    }
}

/** 价格图: 阶梯线 + 浅填充, avg 虚线标在轴上, 现在点带数值, 之后为预测虚线。 */
@Composable
private fun PriceChart(data: List<Float>, avg: Float, accent: Color) {
    val k = ink()
    Canvas(Modifier.fillMaxWidth().height(CHART_H + 16.dp)) {
        val axisW = 26.dp.toPx(); val w = size.width - axisW; val h = CHART_H.toPx(); val top = 6.dp.toPx()
        val lo = 0f; val hi = 40f
        fun y(v: Float) = top + (hi - v) / (hi - lo) * (h - top)
        val nowX = w * 0.78f; val step = nowX / (data.size - 1)
        drawRect(accent.copy(alpha = FILL), Offset(0f, top), Size(step * 4, h - top))
        label(k, "空闲", 4.dp.toPx(), top + 7.dp.toPx(), accent)
        listOf(hi, lo).forEach { drawLine(k.faint, Offset(0f, y(it)), Offset(w, y(it)), 1f) }
        drawLine(k.line, Offset(0f, y(avg)), Offset(w, y(avg)), 1f, pathEffect = DASH)
        val p = Path().apply { moveTo(0f, y(data[0])); data.forEachIndexed { i, v -> if (i > 0) { lineTo(i * step, y(data[i - 1])); lineTo(i * step, y(v)) } } }
        val area = Path().apply { addPath(p); lineTo(nowX, h); lineTo(0f, h); close() }
        drawPath(area, accent.copy(alpha = FILL))
        drawPath(p, accent, style = Stroke(1.5f.dp.toPx()))
        drawLine(k.faint, Offset(nowX, top), Offset(nowX, h), 1f)
        val now = Offset(nowX, y(data.last()))
        val fut = Path().apply { moveTo(now.x, now.y); lineTo(nowX + (w - nowX) * 0.3f, now.y); lineTo(nowX + (w - nowX) * 0.3f, y(24f)); lineTo(w, y(24f)) }
        drawPath(fut, accent, style = Stroke(1.5f.dp.toPx(), pathEffect = DASH))
        drawCircle(k.strong, 3.dp.toPx(), now); drawCircle(k.line, 7.dp.toPx(), now, style = Stroke(1f))
        label(k, data.last().toInt().toString(), now.x + 5.dp.toPx(), now.y - 10.dp.toPx(), k.strong, bold = true)
        val ax = size.width
        label(k, "40", ax, y(hi), alignRight = true); label(k, "avg", ax, y(avg), alignRight = true); label(k, "0", ax, y(lo), alignRight = true)
        val by = h + 9.dp.toPx()
        listOf("00", "06", "12").forEachIndexed { i, s -> label(k, s, i * step * 5, by) }
        label(k, "18", nowX - 5.dp.toPx(), by, k.strong, bold = true); label(k, "24", w - 10.dp.toPx(), by)
    }
}

/** 周柱图: 其余柱压暗, 今天亮并标值, 目标虚线, 今天刻度加亮。 */
@Composable
private fun WeekBars(data: List<Float>, target: Float, accent: Color) {
    val k = ink()
    val days = listOf("一", "二", "三", "四", "五", "六", "日")
    Canvas(Modifier.fillMaxWidth().height(CHART_H + 16.dp)) {
        val axisW = 26.dp.toPx(); val w = size.width - axisW; val h = CHART_H.toPx(); val top = 12.dp.toPx()
        val lo = 60f; val hi = 100f
        fun y(v: Float) = top + (hi - v) / (hi - lo) * (h - top)
        listOf(hi, lo).forEach { drawLine(k.faint, Offset(0f, y(it)), Offset(w, y(it)), 1f) }
        val slot = w / data.size; val bw = slot * 0.62f
        data.forEachIndexed { i, v ->
            val today = i == data.lastIndex
            val col = if (today) accent else accent.copy(alpha = MUTED)
            drawRoundRect(col, Offset(i * slot + (slot - bw) / 2, y(v)), Size(bw, h - y(v)), CornerRadius(2.dp.toPx()))
            label(k, days[i], i * slot + slot / 2 - 5.dp.toPx(), h + 9.dp.toPx(), if (today) k.strong else k.text, bold = today)
        }
        drawLine(k.line, Offset(0f, y(target)), Offset(w, y(target)), 1f, pathEffect = DASH)
        label(k, data.last().toInt().toString(), data.lastIndex * slot + slot / 2 - 6.dp.toPx(), y(data.last()) - 8.dp.toPx(), k.strong, bold = true)
        val ax = size.width
        label(k, "100", ax, y(hi), alignRight = true); label(k, target.toInt().toString(), ax, y(target), alignRight = true); label(k, "60", ax, y(lo), alignRight = true)
    }
}
