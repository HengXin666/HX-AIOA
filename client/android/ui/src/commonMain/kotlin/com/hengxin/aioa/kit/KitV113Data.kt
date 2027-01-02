package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 插件界面 1.13 的数据类 Kit 件: 时间线, 步骤, 头像组, 图表, Markdown; 用 HX-UI-KT 的 KitRow, ComboChart, RingMeter, CodeBlock 拼 (库里没有同名件)
private const val LABEL_SP = 12
private const val BODY_SP = 13
private const val H_SP = 15
private val AVATAR = 24.dp
private val AVATAR_STEP = 18.dp
private val ICON = 16.dp
private val RING = 96.dp
private const val SEP = " · "

/** 时间线的一条; time 是已经格式化好的时刻。 */
data class KitTimelineItem(val id: String, val time: String, val title: String, val text: String? = null, val tone: KitTone = KitTone.Default, val icon: String? = null, val who: String? = null)

/** 通用时间线 (对齐 HX-UI Timeline): 图标或语气点, 标题, "谁 · 时刻", 说明; 默认露前 peek 条, 其余点 "还有 n 条"。 */
@Composable
fun KitTimeline(items: List<KitTimelineItem>, modifier: Modifier = Modifier, peek: Int = KIT_PEEK, empty: String? = null) {
    if (items.isEmpty()) return KitQuiet(empty ?: "暂无", modifier)
    val c = Aioa.colors
    var all by rememberSaveable(items.size) { mutableStateOf(false) }
    val shown = if (all) items else items.take(peek)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        shown.forEach { e ->
            val tint = e.tone.takeIf { t -> t != KitTone.Default }?.color(c.textSecondary) ?: c.textSecondary
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.width(ICON).padding(top = 2.dp), contentAlignment = Alignment.Center) { if (e.icon != null) Icon(e.icon, tint, ICON) else Dot(tint) }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(e.title, c.text, BODY_SP, weight = FontWeight.Medium, maxLines = 2)
                    Text(listOfNotNull(e.who, e.time).joinToString(SEP), c.textSecondary, LABEL_SP)
                    e.text?.let { t -> Text(t, c.textSecondary, LABEL_SP, maxLines = 3) }
                }
            }
        }
        if (!all && items.size > peek) HxButton("还有 ${items.size - peek} 条", { all = true }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
    }
}

/** 步骤的一步; status 是 done / current / todo / error。 */
data class KitStepItem(val id: String, val title: String, val status: String, val note: String? = null)

/** 步骤清单 (对齐 HX-UI Steps): 一步一行, 行首语气点, 右侧状态标签; labels 是状态 -> (字, 语气), 两端同协议 VIEW_STEP_STATE。 */
@Composable
fun KitStepList(items: List<KitStepItem>, labels: Map<String, Pair<String, KitTone>>, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    KitRowGroup(modifier) {
        items.forEach { s ->
            val (word, tone) = labels[s.status] ?: (s.status to KitTone.Muted)
            KitRow(s.title, s.note.orEmpty(), dim = s.status == "todo", tags = listOf(KitTag(word, tone)), lead = { Dot(tone.color(c.textSecondary)) })
        }
    }
}

/** 头像组的一个人; face 由调用方画 (人按账号取, 只有名字画兜底)。 */
data class KitAvatarItem(val key: String, val name: String, val face: @Composable (Dp) -> Unit)

/** 头像组 (对齐 HX-UI AvatarGroup + AvatarGroupCount): 叠排, 超出 max 写 +n, 后面一句说明。 */
@Composable
fun KitAvatars(items: List<KitAvatarItem>, modifier: Modifier = Modifier, max: Int = items.size, label: String? = null) {
    val c = Aioa.colors
    val shown = items.take(max.coerceAtLeast(1))
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.width(AVATAR + AVATAR_STEP * (shown.size - 1))) {
            shown.forEachIndexed { i, a -> Box(Modifier.padding(start = AVATAR_STEP * i)) { a.face(AVATAR) } }
        }
        if (items.size > shown.size) CountChip(items.size - shown.size)
        label?.let { Text(it, c.textSecondary, LABEL_SP) }
    }
}

/** 图表的一个系列; series 是系列色序号 (THEME_SERIES)。 */
data class KitChartSeries(val name: String, val values: List<Float>, val series: Int? = null)

/** 折线 / 面积 / 柱 / 饼 / 环图 (与消息里的 chart 围栏同一份 spec): 前三种画 ComboChart (按住看数), 饼与环画 RingMeter 加图例。 */
@Composable
fun KitChart(kind: String, labels: List<String>, series: List<KitChartSeries>, modifier: Modifier = Modifier, unit: String? = null, height: Int? = null) {
    val c = Aioa.colors
    val colorOf = { i: Int, s: KitChartSeries -> c.series(s.series ?: i) }
    if (kind == "pie" || kind == "donut") {
        val s = series.firstOrNull() ?: return
        val sum = s.values.sum().takeIf { it > 0f } ?: return
        val parts = s.values.mapIndexed { i, v -> TickPart(v / sum, c.series(i), labels.getOrElse(i) { "" }) }
        Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            RingMeter(parts, size = RING, stroke = if (kind == "pie") RING / 2 else 10.dp)
            TickLegend(parts, Modifier.weight(1f))
        }
        return
    }
    val k = when (kind) {
        "bar" -> ComboKind.BAR
        "area" -> ComboKind.AREA
        else -> ComboKind.LINE
    }
    val suffix = unit?.let { " $it" }.orEmpty()
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        ComboChart(labels, series.mapIndexed { i, s -> ComboSeries(s.name, s.values, colorOf(i, s), k) }, height = height?.dp ?: 168.dp, tipValue = { _, v -> "${fmt(v)}$suffix" })
        if (series.size > 1) TickLegend(series.mapIndexed { i, s -> TickPart(1f / series.size, colorOf(i, s), s.name) })
    }
}

/** 一段 Markdown 正文 (对齐 HX-UI agent Markdown 的子集): 标题, 列表, 引用, 代码围栏, 段落; 不认 HTML, 行内记号原样去掉。 */
@Composable
fun KitMarkdown(text: String, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val blocks = remember(text) { mdBlocks(text) }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEach { b ->
            when (b.kind) {
                MdKind.Head -> Text(b.text, c.text, H_SP, weight = FontWeight.SemiBold, maxLines = 2)
                MdKind.Item -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(b.mark, c.textSecondary, BODY_SP)
                    Text(b.text, c.text, BODY_SP, Modifier.weight(1f), maxLines = Int.MAX_VALUE)
                }
                MdKind.Quote -> Text(b.text, c.textSecondary, BODY_SP, Modifier.padding(start = 12.dp), maxLines = Int.MAX_VALUE)
                MdKind.Code -> CodeBlock(b.text, Modifier.fillMaxWidth(), language = b.mark.ifEmpty { null }, lineNumbers = false)
                MdKind.Para -> Text(b.text, c.text, BODY_SP, maxLines = Int.MAX_VALUE)
            }
        }
    }
}

internal enum class MdKind { Head, Item, Quote, Code, Para }

internal data class MdBlock(val kind: MdKind, val text: String, val mark: String = "")

private val HEAD = Regex("^#{1,6}\\s+(.*)$")
private val BULLET = Regex("^\\s*[-*+]\\s+(.*)$")
private val ORDERED = Regex("^\\s*(\\d+)[.)]\\s+(.*)$")
private val INLINE = Regex("\\*\\*(.+?)\\*\\*|__(.+?)__|`([^`]+)`|\\[([^\\]]+)]\\([^)]*\\)")
private const val FENCE = "```"

/** 行内: 粗体与行内代码去掉记号, 链接只留文字 (链接点开走 KitLink, 这里不画可点的链接)。 */
internal fun mdInline(s: String): String = INLINE.replace(s) { m -> m.groupValues.drop(1).first { it.isNotEmpty() } }

/** 按行切块: 围栏代码原样, 连续的普通行合成一段。 */
internal fun mdBlocks(text: String): List<MdBlock> {
    val out = mutableListOf<MdBlock>()
    val para = mutableListOf<String>()
    val flush = { if (para.isNotEmpty()) { out += MdBlock(MdKind.Para, mdInline(para.joinToString(" "))); para.clear() } }
    val lines = text.replace("\r\n", "\n").split('\n')
    var i = 0
    while (i < lines.size) {
        val l = lines[i]
        val t = l.trim()
        when {
            t.startsWith(FENCE) -> {
                flush()
                val body = mutableListOf<String>()
                i++
                while (i < lines.size && !lines[i].trim().startsWith(FENCE)) body += lines[i++]
                out += MdBlock(MdKind.Code, body.joinToString("\n"), t.removePrefix(FENCE).trim())
            }
            t.isEmpty() -> flush()
            HEAD.matches(t) -> { flush(); out += MdBlock(MdKind.Head, mdInline(HEAD.find(t)!!.groupValues[1])) }
            BULLET.matches(l) -> { flush(); out += MdBlock(MdKind.Item, mdInline(BULLET.find(l)!!.groupValues[1]), "•") }
            ORDERED.matches(l) -> { flush(); ORDERED.find(l)!!.groupValues.let { g -> out += MdBlock(MdKind.Item, mdInline(g[2]), "${g[1]}.") } }
            t.startsWith(">") -> { flush(); out += MdBlock(MdKind.Quote, mdInline(t.removePrefix(">").trim())) }
            else -> para += t
        }
        i++
    }
    flush()
    return out
}
