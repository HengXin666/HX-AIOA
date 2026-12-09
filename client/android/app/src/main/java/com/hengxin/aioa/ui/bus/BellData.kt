package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.kit.KitQuiet
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.DataTone
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.SourceLine
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.DataGroup
import com.hengxin.aioa.proto.Lane
import com.hengxin.aioa.proto.OverviewItem
import com.hengxin.aioa.proto.SEVERITY_CRITICAL
import com.hengxin.aioa.proto.SEVERITY_WARNING
import com.hengxin.aioa.proto.StripEvent
import com.hengxin.aioa.proto.StripKind
import com.hengxin.aioa.proto.StripRow
import com.hengxin.aioa.proto.laneOf
import com.hengxin.aioa.proto.stripLine
import com.hengxin.aioa.proto.toMsg
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ago
import com.hengxin.aioa.ui.pview.PluginPageNav
import com.hengxin.aioa.ui.settings.SettingsPage

// 铃铛数据道 (#270, #431): 先是每个数据来源一行的小看板 (没有告警也列出, 有告警的置顶), 再是未处理事件 (一条一张 DataCard, 点开算确认)
private const val SEVERITY_NORMAL = "normal"
private const val SEVERITY_INFO = "info"
private val LAYERS = listOf(Constants.PRIORITY_NEED_ME, Constants.PRIORITY_HAPPENING, Constants.PRIORITY_WORTH_READING)
private val TONE = mapOf(SEVERITY_CRITICAL to DataTone.Critical, SEVERITY_WARNING to DataTone.Warn)
private val WORD = mapOf(SEVERITY_CRITICAL to "严重", SEVERITY_WARNING to "警告", SEVERITY_NORMAL to "正常", SEVERITY_INFO to "报告")

/** 数据道的一条推送事件或报告 (可确认); src / subject 用来挂到它所属的来源行。 */
data class BellData(
    override val id: String,
    override val group: String,
    override val severity: String,
    override val ts: Long,
    override val title: String,
    val caption: String = "",
    val item: OverviewItem? = null,
    override val src: String? = null,
    override val subject: String? = null,
) : StripEvent {
    val channel: String? get() = item?.ev?.toMsg()?.groupKey()
}

/** 总览各层里推送源发的, 还没确认的事件与报告。 */
fun bellData(chat: ChatModel): List<BellData> = LAYERS.flatMap { chat.feed.layers[it].orEmpty() }
    .filter { it.ev.kind != Constants.KIND_TASK && laneOf(it.ev.kind, it.ev.by) == Lane.Data && !chat.seen.has(it.ev.id) }
    .map { BellData(it.ev.id, it.ev.source.name, it.ev.severity ?: SEVERITY_INFO, it.ev.ts, it.ev.title, it.ev.summary.orEmpty(), it, it.ev.source.id, it.ev.subject) }

/** 点一行进它的页面: 主机, 指标, CF 去资源站; GitHub 去 GitHub; 空间去它的看板; 插件页面去 我的 → 插件; 其余打开最新一条事件的会话。 */
private fun openRow(chat: ChatModel, r: StripRow, open: (BusPage) -> Unit) {
    when (r.kind) {
        StripKind.Host, StripKind.Metric, StripKind.Cf -> open(BusPage.Resources)
        StripKind.Github -> open(BusPage(BusPage.Kind.GITHUB))
        StripKind.Space -> open(BusPage(BusPage.Kind.BOARD, r.id.removePrefix("space:")))
        StripKind.Page -> {
            val (plugin, mount) = r.id.removePrefix("page:").split(":", limit = 2).let { it.first() to it.last() }
            PluginPageNav.open(mount, plugin = plugin)
            open(BusPage(BusPage.Kind.ME, SettingsPage.PLUGINS.name))
        }
        StripKind.Source -> (r.events.firstOrNull() as? BellData)?.let { openEvent(chat, it) }
    }
}

private fun openEvent(chat: ChatModel, d: BellData) {
    val item = d.item ?: return
    ackData(chat, item)
    d.channel?.let { chat.groups.openAt(it, item.ev.seq) }
}

/** 数据道: 来源小看板 + 未处理事件; 一个来源都没有时是空态。 */
@Composable
fun DataLane(chat: ChatModel, rows: List<StripRow>, groups: List<DataGroup<BellData>>, open: (BusPage) -> Unit) {
    if (rows.isEmpty() && groups.isEmpty()) { KitQuiet("还没有数据来源", Modifier.padding(16.dp), icon = "activity"); return }
    if (rows.isNotEmpty()) KitRowGroup {
        rows.forEach { r ->
            val l = stripLine(r) { ago(it) }
            SourceLine(l.title, l.sub, l.icon, l.level, l.figs, spark = l.spark, alerts = l.alerts, critical = l.critical, note = l.note, derived = l.derived, onClick = { openRow(chat, r, open) })
        }
    }
    if (groups.isEmpty()) return
    SheetLabel("未处理事件", Modifier.padding(top = 8.dp))
    groups.forEach { g ->
        Text(g.group, Aioa.colors.textSecondary, 12, Modifier.padding(start = 8.dp, top = 4.dp), weight = FontWeight.Medium)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            g.items.forEach { d ->
                DataCard(
                    "activity", d.title, WORD[d.severity].orEmpty(), meta = ago(d.ts), caption = d.caption,
                    tone = TONE[d.severity] ?: DataTone.Neutral, onClick = d.item?.let { { openEvent(chat, d) } },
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
