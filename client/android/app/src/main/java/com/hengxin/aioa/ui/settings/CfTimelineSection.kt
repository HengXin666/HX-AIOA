package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.hxui.AdaptiveGrid
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitSegment

// CF 额度按时段 (#215, 布局 v2 数据卡): 每个产品一行摘要, 点开每项一张走势卡 (画法在 pages 的 CfTimelineCard); 与 Web CfTimelinePanel 同名同义。
private const val PATH = ApiPaths.PATH_CF_USAGE
private const val BUCKET_HOUR = "1h"
private const val BUCKET_HALF = "30m"
private val PRODUCTS = listOf("do" to "Durable Objects", "d1" to "D1", "worker" to "Workers")

/** CF 额度页里的 "按时段": 1 小时 / 30 分钟切换, 每个产品一组, 手机一列, 平板两列。 */
@Composable
fun CfTimelineSection() {
    var bucket by rememberSaveable { mutableStateOf(BUCKET_HOUR) }
    // 每种桶各存一份: 切换时直接显示上次的
    val data = rememberCached("cf-tl-$bucket", PATH, mapOf("bucket" to bucket))
    val c = Aioa.colors
    KitSegment(listOf(BUCKET_HOUR, BUCKET_HALF), bucket, { if (it == BUCKET_HOUR) "1 小时" else "30 分钟" }, { bucket = it }, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
    val b = data.body
    val tl = timeline(b?.optJSONObject("timeline"))
    when {
        b == null && data.error.isNotEmpty() -> SettingsGroup { NoteRow(data.error, c.danger) }
        b == null -> SettingsGroup { KitLoading(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), rows = 1) }
        tl == null -> SettingsGroup { NoteRow(b.optString("timelineError").ifEmpty { "服务端还没有时段数据" }, c.textSecondary) }
        else -> {
            val foot = "统计日按 UTC, 下次重置 ${hm(tl.resetAt)} (本地时间) · 数据 ${hm(tl.at)} · 服务端缓存 5 分钟"
            PRODUCTS.forEachIndexed { i, (key, label) ->
                val list = tl.series.filter { it.product == key }
                if (list.isNotEmpty()) ProductGroup(label, list, tl, open0 = key == PRODUCTS.first().first, footer = if (i == PRODUCTS.lastIndex) foot else null)
            }
        }
    }
}

/** 一个产品: 一行 (KitRow, 点开 / 收起), 结论放不限行的次行 (标题单行会截成 "…", #1736 同 Web 折叠摘要), 展开后每项一张数据卡。 */
@Composable
private fun ProductGroup(label: String, list: List<CfTlSeries>, tl: CfTimelineData, open0: Boolean, footer: String?) {
    var open by rememberSaveable(label) { mutableStateOf(open0) }
    SettingsGroup(label, footer = footer) {
        KitRow(
            "${list.size} 项 · 按时段", summaryOf(list), subLines = Int.MAX_VALUE, status = if (open) "收起" else "展开", statusColor = Aioa.colors.accent,
            lead = { GlassGlyph("gauge") }, onClick = { open = !open },
        )
    }
    if (open) Column(verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        AdaptiveGrid(list, minCell = 320.dp, maxCols = 2) { SeriesCard(it, tl) }
    }
}

