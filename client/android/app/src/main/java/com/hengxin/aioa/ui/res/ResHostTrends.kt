package com.hengxin.aioa.ui.res

import androidx.compose.runtime.Composable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.CellStatus
import com.hengxin.hxui.ChartTick
import com.hengxin.hxui.DataCard
import com.hengxin.hxui.DataTone
import com.hengxin.hxui.StatusCells
import com.hengxin.hxui.StatusLegend
import com.hengxin.hxui.chartPalette
import com.hengxin.hxui.dataToneOf
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.ui.beatsNow
import com.hengxin.aioa.ui.one
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 心跳串的字: 正常 / 延迟大 / 失联 / 没有数据 (同 Heartbeat.kt)
private val BEAT_STATUS = mapOf('g' to CellStatus.Up, 'y' to CellStatus.Degraded, 'r' to CellStatus.Down)
private const val DAY_MS = 86_400_000L
// 在线率低于这里算留意 / 严重
private const val UP_WARN = 99f
private const val UP_CRIT = 95f
private const val UNIT_PCT = "%"

private fun hm(ms: Long) = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ms))

/**
 * 主机详情的 24 小时在线 (refs/grok-cards.png): 每 24 分钟一格的状态格, 按正常 / 延迟 / 失联 / 无数据上色, 只在在线时放在活动卡下面 (离线时在离线处置卡里)。
 * CPU / 内存等走势改由 HostTrendBlock (app/src/pages HostDetailViews.kt, #167) 画六张图, 这里不再画。
 */
@Composable
internal fun HostUptime(h: HostCard) {
    val pal = chartPalette()
    val beats = beatsNow(h) ?: return
    val cells = beats.map { BEAT_STATUS[it] ?: CellStatus.NoData }
    if (cells.isEmpty()) return
    val known = cells.filter { it != CellStatus.NoData }
    val up = h.avail?.toFloat() ?: if (known.isEmpty()) null else known.count { it == CellStatus.Up } * PCT.toFloat() / known.size
    val now = System.currentTimeMillis()
    DataCard(
        "activity", "在线", up?.let { one(it.toDouble()) } ?: "-", unit = if (up != null) UNIT_PCT else "", meta = "24 小时",
        tone = up?.let { dataToneOf(it, UP_WARN, UP_CRIT, lowerIsWorse = true) } ?: DataTone.Neutral,
        caption = if (h.online) "现在在线 · 每格 24 分钟" else "已离线", accent = pal.green, chartBelow = true,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            StatusCells(cells, ticks = listOf(ChartTick(0f, hm(now - DAY_MS)), ChartTick(1f, "现在", now = true)))
            StatusLegend(cells)
        }
    }
}
