package com.hengxin.aioa.ui.bus

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.DataTone
import com.hengxin.aioa.kit.METRIC_UNITS
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.DataEntry
import com.hengxin.aioa.proto.DataGroup
import com.hengxin.aioa.proto.Lane
import com.hengxin.aioa.proto.OverviewItem
import com.hengxin.aioa.proto.SEVERITY_CRITICAL
import com.hengxin.aioa.proto.SEVERITY_WARNING
import com.hengxin.aioa.proto.laneOf
import com.hengxin.aioa.proto.toMsg
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ago
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

// 铃铛数据道 (#270): 推送源的事件与报告, 主人还有每个指标的最新值; 一条一张 DataCard, 按来源分组, 严重的置顶 (协议 dataGroups)
private const val METRICS_LATEST_PATH = "api/v1/metrics/latest"
private const val SEVERITY_NORMAL = "normal"
private const val SEVERITY_INFO = "info"
private val LAYERS = listOf(Constants.PRIORITY_NEED_ME, Constants.PRIORITY_HAPPENING, Constants.PRIORITY_WORTH_READING)
// 同协议 METRIC_FIELDS 的显示名
private val METRIC_NAMES = mapOf(
    "cpu" to "CPU", "mem" to "内存", "disk" to "磁盘", "gpu" to "GPU", "temp" to "温度", "load" to "负载",
    "net" to "网络", "up" to "在线", "rx" to "下行", "tx" to "上行",
)
private val TONE = mapOf(SEVERITY_CRITICAL to DataTone.Critical, SEVERITY_WARNING to DataTone.Warn)
private val WORD = mapOf(SEVERITY_CRITICAL to "严重", SEVERITY_WARNING to "警告", SEVERITY_NORMAL to "正常", SEVERITY_INFO to "报告")

/** 数据道的一条: 事件 / 报告 (item 非空, 可确认) 或一个指标的最新值 (value 是读数)。 */
data class BellData(
    override val id: String,
    override val group: String,
    override val severity: String,
    override val ts: Long,
    val title: String,
    val caption: String = "",
    val value: String? = null,
    val unit: String = "",
    val item: OverviewItem? = null,
) : DataEntry {
    val channel: String? get() = item?.ev?.toMsg()?.groupKey()
}

/** 总览各层里推送源发的, 还没确认的事件与报告。 */
fun bellData(chat: ChatModel): List<BellData> = LAYERS.flatMap { chat.feed.layers[it].orEmpty() }
    .filter { it.ev.kind != Constants.KIND_TASK && laneOf(it.ev.kind, it.ev.by) == Lane.Data && !chat.seen.has(it.ev.id) }
    .map { BellData(it.ev.id, it.ev.source.name, it.ev.severity ?: SEVERITY_INFO, it.ev.ts, it.ev.title, it.ev.summary.orEmpty(), item = it) }

/** 主人打开数据道时取一次全部主体的指标最新值 (GET metrics/latest 不带 subjects)。 */
@Composable
fun rememberBellMetrics(on: Boolean): State<List<BellData>> {
    val context = LocalContext.current
    return produceState(emptyList(), on) { if (on && Auth.load(context)?.role == ROLE_OWNER) value = loadMetrics(context) }
}

private suspend fun loadMetrics(context: Context): List<BellData> = withContext(Dispatchers.IO) {
    val all = Api.call(context, "GET", listOf(METRICS_LATEST_PATH)).body?.optJSONObject("metrics") ?: return@withContext emptyList()
    all.keys().asSequence().flatMap { subject -> metricsOf(subject, all.getJSONObject(subject)) }.toList()
}

private fun metricsOf(subject: String, m: JSONObject): Sequence<BellData> {
    val values = m.optJSONObject("values") ?: return emptySequence()
    val units = m.optJSONObject("units")
    return values.keys().asSequence().map { f ->
        val v = values.getDouble(f)
        BellData("$subject|$f", subject, SEVERITY_NORMAL, m.optLong("ts"), METRIC_NAMES[f] ?: f, value = if (v % 1.0 == 0.0) v.toLong().toString() else "%.1f".format(v), unit = units?.optString(f)?.ifEmpty { null } ?: METRIC_UNITS[f].orEmpty())
    }
}

/** 数据道: 每个来源一个小标题, 下面一条一张 DataCard; 点事件去看会话并算确认。 */
@Composable
fun DataLane(chat: ChatModel, groups: List<DataGroup<BellData>>, after: () -> Unit) {
    if (groups.isEmpty()) { BusEmpty("0", "还没有数据"); return }
    groups.forEach { g ->
        Text(g.group, Aioa.colors.textSecondary, 12, Modifier.padding(start = 8.dp, top = 4.dp), weight = FontWeight.Medium)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            g.items.forEach { d ->
                val open = d.item?.let { item -> { ackData(chat, item); d.channel?.let { chat.groups.openAt(it, item.ev.seq) }; after() } }
                DataCard(
                    if (d.value != null) "gauge" else "activity", d.title, d.value ?: WORD[d.severity].orEmpty(), unit = d.unit, meta = ago(d.ts),
                    caption = d.caption, tone = TONE[d.severity] ?: DataTone.Neutral, onClick = open,
                )
            }
        }
    }
}

/** 确认一条数据: 记已看, 群里也算已读。 */
private fun ackData(chat: ChatModel, item: OverviewItem) {
    chat.seen.mark(item.ids.ifEmpty { listOf(item.ev.id) } + item.ev.id)
    if (item.ev.seq > 0) chat.groups.markSeen(listOf(item.ev.seq))
}
