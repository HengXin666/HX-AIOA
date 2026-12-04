package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.BigReadout
import com.hengxin.aioa.kit.FocusBars
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.AppPower
import com.hengxin.aioa.data.PowerModel
import com.hengxin.aioa.data.PowerParts
import com.hengxin.aioa.data.UsageLog
import com.hengxin.aioa.data.WeekReports
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.report.Legend
import com.hengxin.aioa.ui.report.mah
import com.hengxin.aioa.ui.report.powerColors
import com.hengxin.aioa.ui.report.powerParts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// 调试页 "近 24 小时耗电 · 本 App (估算)" (#142): 每小时一点, 与周报同一套估算

private const val HOURS = 24
private const val HOUR_MS = 3_600_000L
private val POWER_CHART_H = 80.dp
// 柱下只标三处: 最早, 中间, 当前小时
private val HOUR_LABELS = mapOf(0 to "24h 前", HOURS / 2 to "12h 前", HOURS - 1 to "现在")

/** 近 24 小时按小时切的本 App 估算耗电 (最后一段到现在)。 */
class AppPowerDay(val hours: List<PowerParts>, val capacityMah: Double?) {
    val total: PowerParts get() = hours.fold(PowerParts.ZERO) { a, b -> a + b }
}

private fun loadDay(context: android.content.Context): AppPowerDay {
    val now = System.currentTimeMillis()
    val end = now - now % HOUR_MS + HOUR_MS
    val edges = LongArray(HOURS + 1) { end - (HOURS - it) * HOUR_MS }
    AppPower.sample(context, "ui", now)
    val sessions = WeekReports.sessionsOf(context, UsageLog(context), edges.first(), now)
    return AppPowerDay(PowerModel.buckets(AppPower.samples(context, edges.first(), end), sessions, edges), AppPower.capacityMah(context))
}

@Composable
fun AppPowerVisual(tick: Int) {
    val context = LocalContext.current
    val day = produceState<AppPowerDay?>(null, tick) { value = withContext(Dispatchers.IO) { runCatching { loadDay(context) }.getOrNull() } }.value ?: return
    val c = Aioa.colors
    val colors = powerColors()
    val total = day.total
    // 活动卡读法: 大读数 (总耗电) + 只亮当前小时的柱图 + 按来源分色的刻度条与图例
    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (total.total <= 0.0) return@Column Text("还没有采样: 从这一版起, App 退到后台或后台服务唤醒时记一次。", c.textSecondary, 12, maxLines = 2)
        val (num, unit) = mah(total.total).split(' ').let { it[0] to it.getOrElse(1) { "" } }
        BigReadout("近 24 小时", num, unit = unit, note = day.capacityMah?.let { "约满电的 %.1f%%".format(total.total * 100 / it) }.orEmpty())
        FocusBars(
            day.hours.map { it.total.toFloat() }, colors[0], labels = List(day.hours.size) { i -> HOUR_LABELS[i].orEmpty() },
            fmt = { "%.1f".format(it) }, height = POWER_CHART_H,
        )
        val parts = powerParts(total)
        TickMeter(parts.mapIndexed { i, (name, v) -> TickPart((v / total.total).toFloat(), colors[i], name) }, height = 14.dp)
        Legend(parts.mapIndexed { i, (name, v) -> "$name ${mah(v)}" to colors[i] })
    }
}
