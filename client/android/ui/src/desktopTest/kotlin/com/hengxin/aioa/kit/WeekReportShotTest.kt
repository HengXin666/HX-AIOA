package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.report.DayAvg
import com.hengxin.aioa.ui.report.WeekHero
import com.hengxin.aioa.ui.report.WeekKpi
import com.hengxin.aioa.ui.report.WeekMessages
import com.hengxin.aioa.ui.report.WeekMsgCounts
import com.hengxin.aioa.ui.report.daysCounted
import com.hengxin.aioa.ui.report.perDayText
import com.hengxin.aioa.ui.report.recordedDays
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals

// 周报头两块 (#2041 第二刀): 渲染 app/src/pages 的真页面 (WeekHero, WeekMessages) 与真口径 (perDayText), 出到 app-shots 产物
private const val W = 412
private const val H = 1080
private const val SCALE = 2f
private const val SETTLE_MS = 2200L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"

private val ZONE = ZoneId.of("Asia/Shanghai")
private val MON = LocalDate.of(2026, 12, 21)
private val PREV_MON = MON.minusDays(7)

// 样例: 今天周三, 本周计入 3 天; 上周 7 天都有记录 (记录起点更早)
private val WED = MON.plusDays(2)
private val SINCE = PREV_MON.minusDays(3).atStartOfDay(ZONE).toInstant().toEpochMilli()
private const val CUR_MIN = 312L
private const val PREV_MIN = 735L
private const val CUR_MSGS = 186L
private const val PREV_MSGS = 420L

private fun minutes(): Array<IntArray> = Array(7) { d -> IntArray(24) { h -> if (d < 3 && h in 9..22) (h * 7 + d * 11) % 13 else 0 } }

private fun msgDays(): Array<IntArray> = Array(7) { d -> if (d < 3) intArrayOf(14 + d * 3, 30 + d * 5, 9 + d) else IntArray(3) }

class WeekReportShotTest {
    private val cur = daysCounted(MON, 7, WED)
    private val usageText = perDayText("前台时长", "分", DayAvg(CUR_MIN, cur), DayAvg(PREV_MIN, recordedDays(PREV_MON, SINCE, ZONE)))
    private val msgText = perDayText("消息", "条", DayAvg(CUR_MSGS, cur), DayAvg(PREV_MSGS, 7))

    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark)) {
                        Column(Modifier.fillMaxSize().background(Aioa.colors.page).padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) { page() }
                    }
                }
            }
            var t = 0L
            while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            val image = scene.render(SETTLE_MS * 1_000_000)
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun 口径句子() {
        assertEquals("前台时长 平均每天 104 分 (312 分 / 3 天), 上周 平均每天 105 分 (735 分 / 7 天), 计入天数不同 (3 对 7 天), 不可比", usageText)
        assertEquals("消息 平均每天 62 条 (186 条 / 3 天), 上周 平均每天 60 条 (420 条 / 7 天), 计入天数不同 (3 对 7 天), 不可比", msgText)
    }

    @Test fun 周报_前台时长与消息() = shot("report-01-week-quant") {
        val days = msgDays()
        val m = WeekMsgCounts(days.sumOf { it[0] }, days.sumOf { it[1] }, days.sumOf { it[2] }, 120, 9, days)
        val kpis = listOf(WeekKpi(41, "打开次数"), WeekKpi(m.total, "条消息"), WeekKpi(17, "个交流对象"), WeekKpi(2_310, "次请求"))
        WeekHero(CUR_MIN.toInt(), usageText, kpis, minutes(), null, Modifier)
        WeekMessages(m, msgText, Modifier)
    }
}
