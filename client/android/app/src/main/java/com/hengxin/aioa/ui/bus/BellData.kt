package com.hengxin.aioa.ui.bus

import com.hengxin.hxui.KitQuiet
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.groupKey
import com.hengxin.hxui.Card
import com.hengxin.hxui.CardHeader
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.Point
import com.hengxin.hxui.color
import com.hengxin.aioa.kit.POINT_BOT_BOARD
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
import com.hengxin.aioa.ui.ago
import com.hengxin.aioa.ui.pview.OverviewPluginCards
import com.hengxin.aioa.ui.pview.PluginSlotBlocks
import com.hengxin.aioa.ui.pview.SLOT_OVERVIEW_CARD
import com.hengxin.aioa.ui.settings.CfUsageCard

// 铃铛数据道 (#270, #574): 总览; 未确认的严重 / 警告事件是最上面的紧凑行 (点开算确认, 多了折叠), 下面是设备, GitHub, CF 与插件卡片, 没数据的段自己不出
private const val SEVERITY_INFO = "info"
private val LAYERS = listOf(Constants.PRIORITY_NEED_ME, Constants.PRIORITY_HAPPENING, Constants.PRIORITY_WORTH_READING)
private val TONE = mapOf(SEVERITY_CRITICAL to KitTone.Danger, SEVERITY_WARNING to KitTone.Warning)
// 告警行最多先列几条, 其余收进 "还有 N 条"; 右侧说明超过这么多字截断, 免得挤掉标题
private const val ALERTS_SHOWN = 2
private const val CAPTION_MAX = 14
private val GITHUB_ONLY = listOf(Constants.GITHUB_TODAY_MOUNT)
private const val GITHUB_MORE = "GitHub"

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


/**
 * 数据道: overview 为真 (不属于任何项目) 时是全局总览, 否则只列本项目的告警。
 * Agent 看板 (#1146) 在项目内外都排最上面: 手机外壳的日常总览就是会话首页, 这里是它在手机上唯一顺手的位置。
 */
@Composable
fun DataLane(chat: ChatModel, data: List<BellData>, overview: Boolean, open: (BusPage) -> Unit) {
    val alerts = dataGroups(data.filter { it.severity in TONE }).flatMap { it.items }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Point(POINT_BOT_BOARD) { com.hengxin.aioa.ui.overview.BotBoard() }
        if (!overview && alerts.isEmpty()) { KitQuiet("本项目没有未处理的告警", Modifier.padding(16.dp), icon = "circle-check"); return@Column }
        if (alerts.isNotEmpty()) {
            SheetLabel("未处理告警")
            AlertRows(chat, alerts)
        }
        if (!overview) return@Column
        if (alerts.isNotEmpty()) SheetLabel("总览")
        val hosts = chat.metrics.hosts
        if (hosts.isNotEmpty()) Card(onClick = { open(BusPage.Resources) }) {
            CardHeader("server", "设备", "${hosts.count { it.online }}/${hosts.size} 在线")
            DeviceGrid(chat.metrics, hosts)
        }
        // GitHub 今天 (#1361): github 插件挂在 overview.card 的那一张, 外框右上 "GitHub" 进 GitHub 页
        if (chat.github.enabled) {
            PluginSlotBlocks(SLOT_OVERVIEW_CARD, chat.views, only = GITHUB_ONLY, plugin = Constants.GITHUB_PLUGIN, more = GITHUB_MORE to { open(BusPage(BusPage.Kind.GITHUB)) })
        }
        CfUsageCard()
        OverviewPluginCards(chat.views)
    }
}

/** 告警: 一条一行 (级别色图标 + 标题 + 来源 · 多久前 + 短说明), 超过 ALERTS_SHOWN 条折叠, 就地展开。 */
@Composable
private fun AlertRows(chat: ChatModel, alerts: List<BellData>) {
    var all by remember { mutableStateOf(false) }
    val rest = alerts.size - ALERTS_SHOWN
    KitRowGroup {
        (if (all) alerts else alerts.take(ALERTS_SHOWN)).forEach { d ->
            val cap = if (d.caption.length > CAPTION_MAX) d.caption.take(CAPTION_MAX) + "…" else d.caption
            KitRow(
                d.title, "${d.group} · ${ago(d.ts)}", status = cap,
                lead = { GlassGlyph("alert-triangle", TONE.getValue(d.severity).color()) },
                end = { if (d.item != null) MetaChevron() }, onClick = d.item?.let { { openEvent(chat, d) } },
            )
        }
        if (rest > 0) KitRow(if (all) "收起" else "还有 $rest 条", open = all, onClick = { all = !all })
    }
}

/** 确认一条数据: 记已看, 群里也算已读。 */
private fun ackData(chat: ChatModel, item: OverviewItem) {
    chat.seen.mark(item.ids.ifEmpty { listOf(item.ev.id) } + item.ev.id)
    if (item.ev.seq > 0) chat.groups.markSeen(listOf(item.ev.seq))
}
