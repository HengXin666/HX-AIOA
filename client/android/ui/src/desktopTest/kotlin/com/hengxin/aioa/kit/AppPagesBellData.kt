package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import com.hengxin.aioa.ui.pview.PvJson

// 铃铛数据道 (#574) 的复刻, 同 App DataLane: 最上面 Agent 看板 (#1146, 画的是 App 同一个 BotBoardView), 未处理告警紧凑行 (有才出, 多于 2 条折叠) + 总览: 设备卡 + GitHub 今天 (插件卡) + CF 额度环
private const val ALERTS_SHOWN = 2

private class AlertShot(val title: String, val sub: String, val caption: String, val tone: KitTone)

private val ALERTS = listOf(
    AlertShot("vps-1 磁盘 93%", "主机探针 · 3 分钟前", "/ 分区剩 2.1 GB", KitTone.Danger),
    AlertShot("CI 失败: HX-AIOA main", "GitHub · 18 分钟前", "截图任务", KitTone.Warning),
    AlertShot("nas-01 温度 52°C", "主机探针 · 25 分钟前", "持续 10 分钟", KitTone.Warning),
)

/** 同 App AlertRows: 一条一行, 超过 2 条收进 "还有 N 条"。 */
@Composable
private fun AlertRowsShot() {
    var all by remember { mutableStateOf(false) }
    val rest = ALERTS.size - ALERTS_SHOWN
    KitRowGroup {
        (if (all) ALERTS else ALERTS.take(ALERTS_SHOWN)).forEach { a ->
            KitRow(a.title, a.sub, status = a.caption, lead = { GlassGlyph("alert-triangle", a.tone.color()) }, end = { MetaChevron() }, onClick = {})
        }
        if (rest > 0) KitRow(if (all) "收起" else "还有 $rest 条", open = all, onClick = { all = !all })
    }
}

// Agent 看板样例 (#1146): 北京时间 2026-12-24 10:00 时三个 Bot, 一个在干活一个歇着一个安静
internal const val BOT_NOW = 1798077600000L
private const val MIN = 60_000L
internal val BOT_ROWS = listOf(
    BotRow("a68", "HX-AIOA · agent-68", "main", "插件开发", "working", 1, "2/4", "铃铛数据道放 Agent 看板", 0, true, BOT_NOW - 2 * MIN, 95 * MIN,
        listOf(bjDayStart(BOT_NOW) + 8 * 60 * MIN to bjDayStart(BOT_NOW) + 9 * 60 * MIN, BOT_NOW - 35 * MIN to BOT_NOW - 2 * MIN)),
    BotRow("a61", "HX-AIOA · agent-61", "main", "安卓", "idle", 2, "", "", 1, false, BOT_NOW - 40 * MIN, 52 * MIN,
        listOf(bjDayStart(BOT_NOW) + 7 * 60 * MIN to bjDayStart(BOT_NOW) + 7 * 60 * MIN + 52 * MIN)),
    BotRow("h1", "HXLoLi-Studio", "main", "", "quiet", 1, "", "", 0, false, BOT_NOW - 600 * MIN, 0, emptyList()),
)

/** 同 App DataLane 最上面那块: 真 BotBoardView, 在线时按样例时刻画。 */
@Composable
internal fun BellBotBoard(s: DirectStatus = DirectStatus(DirectState.LIVE, "vps", BOT_NOW, rows = BOT_ROWS)) = BotBoardView(s, BOT_NOW)

/** 同 App DataLane 在项目里 (只列本项目告警) 且没有告警时: Agent 看板 + 空态。 */
@Composable
internal fun BellDataProjectEmpty() = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    BellBotBoard()
    KitQuiet("本项目没有未处理的告警", Modifier.padding(16.dp), icon = "circle-check")
}

/** 数据页角标: 没确认的严重事件数, 同 App bellDataBadge。 */
internal fun bellDataBadge(quiet: Boolean): String? = if (quiet) null else "1"

@Composable
internal fun BellDataLane(quiet: Boolean) {
    val c = Aioa.colors
    val p = chartPalette()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BellBotBoard()
        if (!quiet) {
            SheetLabel("未处理告警")
            AlertRowsShot()
            SheetLabel("总览")
        }
        Card(onClick = {}) {
            CardHeader("server", "设备", "2/2 在线")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DeviceTileShot("nas-01", "52°C", listOf(36f, 62f, 71f), Modifier.weight(1f))
                DeviceTileShot("vps-1", "41°C", if (quiet) listOf(8f, 41f, 58f) else listOf(8f, 41f, 93f), Modifier.weight(1f))
            }
        }
        // GitHub 今天 (#1361): github 插件挂 overview.card 的那一张 (样例真界面), 外框右上 "GitHub" 进 GitHub 页
        KitBlock("GitHub 今天", icon = "github", action = "GitHub", onAction = {}) { PluginViewBody(PvJson.view(GH_PAGE_FX.getJSONObject("today")), GhPageNoHost) }
        DataCard("gauge", "CF 额度", "41", unit = "%", meta = "今天 · 最高一项", caption = "DO 请求 · 主要来自 hx-aioa", accent = c.warning, tone = DataTone.Ok, onClick = {}) { accent ->
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                RingMeter(listOf(TickPart(0.28f, accent), TickPart(0.13f, p.teal))) { Text("41k", c.text, 12) }
            }
        }
    }
}
