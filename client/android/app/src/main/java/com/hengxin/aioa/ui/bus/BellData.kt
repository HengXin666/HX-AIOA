package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.kit.KitQuiet
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardHeader
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.DataTone
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.proto.DataEntry
import com.hengxin.aioa.proto.Lane
import com.hengxin.aioa.proto.OverviewItem
import com.hengxin.aioa.proto.SEVERITY_CRITICAL
import com.hengxin.aioa.proto.SEVERITY_WARNING
import com.hengxin.aioa.proto.dataGroups
import com.hengxin.aioa.proto.laneOf
import com.hengxin.aioa.proto.toMsg
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.DeviceGrid
import com.hengxin.aioa.ui.GithubHeatCard
import com.hengxin.aioa.ui.GithubOverviewCard
import com.hengxin.aioa.ui.ago
import com.hengxin.aioa.ui.pview.OverviewPluginCards
import com.hengxin.aioa.ui.settings.CfUsageCard

// 铃铛数据道 (#270, #574): 总览; 未确认的严重 / 警告事件在最上面 (点开算确认), 下面是设备, GitHub, CF 与插件卡片, 没数据的段自己不出
private const val SEVERITY_INFO = "info"
private val LAYERS = listOf(Constants.PRIORITY_NEED_ME, Constants.PRIORITY_HAPPENING, Constants.PRIORITY_WORTH_READING)
private val TONE = mapOf(SEVERITY_CRITICAL to DataTone.Critical, SEVERITY_WARNING to DataTone.Warn)
private val WORD = mapOf(SEVERITY_CRITICAL to "严重", SEVERITY_WARNING to "警告")

/** 数据道的一条推送事件或报告 (可确认)。 */
data class BellData(
    override val id: String,
    override val group: String,
    override val severity: String,
    override val ts: Long,
    val title: String,
    val caption: String = "",
    val item: OverviewItem? = null,
) : DataEntry {
    val channel: String? get() = item?.ev?.toMsg()?.groupKey()
}

/** 总览各层里推送源发的, 还没确认的事件与报告。 */
fun bellData(chat: ChatModel): List<BellData> = LAYERS.flatMap { chat.feed.layers[it].orEmpty() }
    .filter { it.ev.kind != Constants.KIND_TASK && laneOf(it.ev.kind, it.ev.by) == Lane.Data && !chat.seen.has(it.ev.id) }
    .map { BellData(it.ev.id, it.ev.source.name, it.ev.severity ?: SEVERITY_INFO, it.ev.ts, it.ev.title, it.ev.summary.orEmpty(), it) }

/** 数据页的角标: 没确认的严重事件数。 */
fun bellDataBadge(data: List<BellData>): Int = data.count { it.severity == SEVERITY_CRITICAL }

private fun openEvent(chat: ChatModel, d: BellData) {
    val item = d.item ?: return
    ackData(chat, item)
    d.channel?.let { chat.groups.openAt(it, item.ev.seq) }
}

/** 数据道: overview 为真 (不属于任何项目) 时是全局总览, 否则只列本项目的告警。 */
@Composable
fun DataLane(chat: ChatModel, data: List<BellData>, overview: Boolean, open: (BusPage) -> Unit) {
    val alerts = dataGroups(data.filter { it.severity in TONE }).flatMap { it.items }
    if (!overview && alerts.isEmpty()) { KitQuiet("本项目没有未处理的告警", Modifier.padding(16.dp), icon = "circle-check"); return }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (alerts.isNotEmpty()) {
            SheetLabel("未处理告警")
            alerts.forEach { d ->
                DataCard(
                    "activity", d.title, WORD[d.severity].orEmpty(), meta = "${d.group} · ${ago(d.ts)}", caption = d.caption,
                    tone = TONE.getValue(d.severity), onClick = d.item?.let { { openEvent(chat, d) } },
                )
            }
        }
        if (!overview) return@Column
        val hosts = chat.metrics.hosts
        if (hosts.isNotEmpty()) Card(onClick = { open(BusPage.Resources) }) {
            CardHeader("server", "设备", "${hosts.count { it.online }}/${hosts.size} 在线")
            DeviceGrid(chat.metrics, hosts)
        }
        if (chat.github.enabled) {
            GithubHeatCard(chat.github)
            GithubOverviewCard(chat.github) { open(BusPage(BusPage.Kind.GITHUB)) }
        }
        CfUsageCard()
        OverviewPluginCards(chat.views)
    }
}

/** 确认一条数据: 记已看, 群里也算已读。 */
private fun ackData(chat: ChatModel, item: OverviewItem) {
    chat.seen.mark(item.ids.ifEmpty { listOf(item.ev.id) } + item.ev.id)
    if (item.ev.seq > 0) chat.groups.markSeen(listOf(item.ev.seq))
}
