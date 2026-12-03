package com.hengxin.aioa.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.BigNumber
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.HeatCells
import com.hengxin.aioa.kit.HeatScale
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.chartPalette
import com.hengxin.aioa.net.ApiCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.DayOfWeek
import java.time.LocalDate

// GitHub 页顶部的提交热力格 (#134): 默认最近 140 天, 可按年切换看全部历史; 带 ETag 缓存读
const val HEAT_DAYS = 140
const val HEAT_ROWS = 7
private const val HEAT_LEVELS = 4
// 第一列不足一周时补位的格子: 不在范围内 (按年看是上一年), 不画 (#145)
const val HEAT_PAD = -1
private const val RECENT = 0
private const val CACHE_HEATMAP = "gh-heatmap"
// 按年看时每列 (含间隔) 的宽度, 一年 53 列横向滚动
private val HEAT_STEP = 13.dp

/** days 按日期从早到晚; years 是有数据的年份 (新的在前); pending 是全部历史还没回填完的仓库数。 */
data class GhHeatmap(
    val days: Map<LocalDate, Int>,
    val updated: Long,
    val years: List<Int> = emptyList(),
    val pending: Int = 0,
    val oldest: String? = null,
)

fun parseHeatmap(b: JSONObject): GhHeatmap {
    val arr = b.optJSONArray("days")
    val days = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
        val o = arr?.optJSONObject(i) ?: return@mapNotNull null
        runCatching { LocalDate.parse(o.optString("date")) to o.optInt("commits") }.getOrNull()
    }.sortedBy { it.first }.toMap(LinkedHashMap())
    val ys = b.optJSONArray("years")
    val years = (0 until (ys?.length() ?: 0)).map { ys!!.optInt(it) }.filter { it > 0 }
    val fill = b.optJSONObject("backfill")
    return GhHeatmap(days, b.optLong("updated"), years, fill?.optInt("pending") ?: 0, fill?.optString("oldest")?.ifEmpty { null })
}

/** 按列 (一周一列, 周一在最上) 排好的格子级别 0..4; 第一列前面补 HEAT_PAD 对齐星期, 这些格不画。 */
fun heatLevels(h: GhHeatmap): List<Int> {
    val start = h.days.keys.minOrNull() ?: return emptyList()
    val end = h.days.keys.max()
    val n = (end.toEpochDay() - start.toEpochDay() + 1).toInt()
    val counts = (0 until n).map { h.days[start.plusDays(it.toLong())] ?: 0 }
    val max = counts.maxOrNull()?.takeIf { it > 0 } ?: 1
    val pad = start.dayOfWeek.value - DayOfWeek.MONDAY.value
    return List(pad) { HEAT_PAD } + counts.map { if (it == 0) 0 else ((it * HEAT_LEVELS + max - 1) / max).coerceIn(1, HEAT_LEVELS) }
}

/** 本周 (周一起) 的提交数。 */
fun weekCommits(h: GhHeatmap, today: LocalDate): Int {
    val monday = today.minusDays((today.dayOfWeek.value - DayOfWeek.MONDAY.value).toLong())
    return h.days.filterKeys { !it.isBefore(monday) && !it.isAfter(today) }.values.sum()
}

/** 到今天为止连续有提交的天数; 今天还没提交就从昨天往前数 (按设备时区分好的天)。 */
fun heatStreak(h: GhHeatmap, today: LocalDate): Int {
    var d = if ((h.days[today] ?: 0) > 0) today else today.minusDays(1)
    var n = 0
    while ((h.days[d] ?: 0) > 0) {
        n++
        d = d.minusDays(1)
    }
    return n
}

/** 今天在 heatLevels 结果里的下标 (含前面补的空格); 不在范围里为 -1。 */
fun todayIndex(h: GhHeatmap, today: LocalDate): Int {
    val start = h.days.keys.minOrNull() ?: return -1
    val end = h.days.keys.max()
    if (today.isBefore(start) || today.isAfter(end)) return -1
    return (start.dayOfWeek.value - DayOfWeek.MONDAY.value) + (today.toEpochDay() - start.toEpochDay()).toInt()
}

/** 回填进度一行: 还在拉就说还剩几个仓库, 拉完说覆盖到哪天。 */
fun backfillLine(h: GhHeatmap): String? = when {
    h.pending > 0 -> "正在回填历史提交, 还有 ${h.pending} 个仓库"
    h.oldest != null -> "历史提交已覆盖到 ${h.oldest}"
    else -> null
}

/** GitHub 页顶部: 本周 (或某一年) 提交数 + 热力格, 下面切年份; 插件停用或服务端没有这个接口时不显示。 */
@Composable
fun GithubHeatCard(gh: GithubState) {
    if (!gh.enabled) return
    val context = LocalContext.current
    var year by rememberSaveable { mutableIntStateOf(RECENT) }
    var heat by remember { mutableStateOf<GhHeatmap?>(null) }
    var years by remember { mutableStateOf<List<Int>>(emptyList()) }
    LaunchedEffect(year) {
        withContext(Dispatchers.IO) {
            // 按设备时区分天 (#139), 和 "本周提交" 一个口径
            val zone = "tz" to java.util.TimeZone.getDefault().id
            val q = if (year == RECENT) mapOf(zone) else mapOf("year" to year.toString(), zone)
            val name = if (year == RECENT) CACHE_HEATMAP else "$CACHE_HEATMAP-$year"
            ApiCache.get(context, name, listOf(Constants.GITHUB_HEATMAP_PATH), q) { body, _ ->
                val m = parseHeatmap(body)
                withContext(Dispatchers.Main) {
                    heat = m
                    if (m.years.isNotEmpty()) years = m.years
                }
            }
        }
    }
    val map = heat ?: return
    if (map.days.isEmpty() && years.isEmpty()) return
    val c = Aioa.colors
    val total = map.days.values.sum()
    val accent = chartPalette().green
    val today = LocalDate.now()
    val streak = heatStreak(map, today)
    val best = map.days.maxByOrNull { it.value }?.takeIf { it.value > 0 }
    val active = map.days.count { it.value > 0 }
    val shown = if (year == RECENT) weekCommits(map, today) else total
    // 数据卡的排法 (refs/grok-cards.png): 头行, 大数字 + 连续天数胶囊, 一行说明, 下面整宽的热力格
    Card {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon("flame", accent, 15.dp)
            Text("提交热力", c.text, GH_ROW_SP, Modifier.weight(1f))
            Text(if (year == RECENT) "近 $HEAT_DAYS 天 · 次" else "$year 年 · 次", c.textSecondary, GH_META_SP)
        }
        Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            BigNumber("$shown", if (year == RECENT) "次 本周" else "次")
            if (streak > 0) SoftTag("连续 $streak 天", c.success)
        }
        // 事实数据 (#140): 本周 / 这一年的提交, 连续天数, 最高一天, 点亮天数; 不做自定的里程碑
        val bestLine = best?.let { "最高 ${it.key.monthValue}-${it.key.dayOfMonth} · ${it.value} 次 · " }.orEmpty()
        Text("$bestLine${if (year == RECENT) "近 $HEAT_DAYS 天" else "这一年"} 亮了 $active 天, 共 $total 次", c.textSecondary, GH_META_SP)
        HeatGrid(map, year != RECENT, if (year == RECENT || year == today.year) todayIndex(map, today) else -1, accent)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(backfillLine(map).orEmpty(), c.textSecondary, 11, Modifier.weight(1f))
            HeatScale(accent)
        }
        if (years.size > 1 || years.firstOrNull()?.let { it != LocalDate.now().year } == true) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Chip("近 $HEAT_DAYS 天", year == RECENT) { year = RECENT }
                years.forEach { y -> Chip("$y", year == y) { year = y } }
            }
        }
    }
}

/** 最近 140 天铺满宽度; 一整年按固定格宽横向滚动, 打开时滚到最右 (最近)。 */
@Composable
private fun HeatGrid(map: GhHeatmap, wide: Boolean, today: Int, accent: Color) {
    val levels = heatLevels(map)
    if (!wide) return HeatCells(levels, HEAT_ROWS, accent, Modifier.padding(top = 8.dp), highlight = today, delayMs = 200)
    val cols = (levels.size + HEAT_ROWS - 1) / HEAT_ROWS
    val scroll = rememberScrollState()
    LaunchedEffect(cols) { scroll.scrollTo(scroll.maxValue) }
    Row(Modifier.fillMaxWidth().padding(top = 8.dp).horizontalScroll(scroll)) {
        HeatCells(levels, HEAT_ROWS, accent, Modifier.width(HEAT_STEP * cols), highlight = today)
    }
}
