package com.hengxin.aioa.ui.settings

import com.hengxin.hxui.stillInk
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Dot
import com.hengxin.hxui.Text
import com.hengxin.hxui.TickMeter
import com.hengxin.hxui.TickPart
import org.json.JSONObject

// CF 额度按 worker 拆分的共用部件: 图例, 分段刻度条, 展开明细
class Part(val name: String, val used: Long)

private const val MAX_WORKERS = 4
private const val OTHER = "其他"
private const val METER_TICKS = 40
private val METER_H = 14.dp

fun partsOf(o: JSONObject): List<Part> = o.optJSONArray("by")?.let { a ->
    (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { Part(it.optString("name"), it.optLong("used")) }
}.orEmpty()

/** 按各项占额度的比例之和排出前几名 worker, 各给一色, 其余归 "其他"。 */
fun topWorkers(rows: List<Pair<List<Part>, Long>>): List<String> =
    rows.flatMap { (by, limit) -> by.map { it.name to (if (limit > 0) it.used.toFloat() / limit else 0f) } }
        .groupBy({ it.first }, { it.second }).mapValues { it.value.sum() }
        .entries.sortedByDescending { it.value }.map { it.key }.take(MAX_WORKERS)

@Composable
fun workerColors(workers: List<String>): (String) -> Color {
    // 静: worker 之间只分灰阶深浅 (由亮到暗), 不再用彩色; 其他归历史灰
    val st = stillInk()
    return { name -> workers.indexOf(name).takeIf { it >= 0 }?.let { st.part(it) } ?: st.hist }
}

@Composable
fun Legend(workers: List<String>, colorOf: (String) -> Color) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        (workers + OTHER).forEach { w ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Dot(colorOf(w))
                Text(w, c.textSecondary, 12)
            }
        }
    }
}

/** 分段细条: 每个 worker 一段灰阶, 占比 = 它的用量 / 额度, 剩下的是空轨。 */
@Composable
fun SegBar(by: List<Part>, limit: Long, colorOf: (String) -> Color) {
    val total = limit.coerceAtLeast(1).toFloat()
    TickMeter(by.map { TickPart(it.used / total, colorOf(it.name)) }, height = METER_H)
}

/** 单色细条: 一项额度的已用比例, 过线才着色。 */
@Composable
fun UseMeter(ratio: Float, warn: Boolean) {
    // 正常是历史线灰, 到 80% 警告色, 到 90% 严重色 (静); warn 仍由调用方按额度口径给
    val tint = if (warn) stillInk().level(ratio) else Color.Unspecified
    TickMeter(listOf(TickPart(ratio.coerceIn(0f, 1f), tint)), height = METER_H)
}

/** 点开一项后的各 worker 明细。 */
@Composable
fun PartList(by: List<Part>, colorOf: (String) -> Color, fmt: (Long) -> String) {
    val c = Aioa.colors
    by.forEach { p ->
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Dot(colorOf(p.name))
            Text(p.name, c.text, 13, Modifier.weight(1f))
            Text(fmt(p.used), c.textSecondary, 12)
        }
    }
}
