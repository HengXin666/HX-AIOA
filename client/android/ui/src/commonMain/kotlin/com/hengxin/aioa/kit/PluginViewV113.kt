package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 插件界面 1.13 (协议 plugin-view-v113.ts, P3; Web ui/pview/ViewV113.tsx, W4): 新节点的模型与 节点 -> Kit 件 的映射, 只做映射与把选择交回插件
// 切点 ui.pview.node (#578 P4 包 Point): 这里的映射是 core: 实现; 动作的只读弹出是 ui.pview.action.pop

/** 行首 (row.lead): 图标, 头像或语气点, 三选一。 */
sealed interface PvLead {
    data class Glyph(val icon: String) : PvLead
    data class Avatar(val uid: String?, val name: String) : PvLead
    data class Tone(val tone: String) : PvLead
}

data class PvAvatarRef(val uid: String?, val name: String)
data class PvMeterSeg(val value: Float, val tone: String? = null, val label: String? = null)
data class PvSegItem(val value: String, val label: String, val icon: String? = null, val count: String? = null)
data class PvSeg(val id: String, val items: List<PvSegItem>, val action: PvAction, val value: String? = null, val label: String? = null)
data class PvSearch(val id: String, val action: PvAction, val placeholder: String? = null, val value: String? = null)
data class PvTimelineItem(val id: String, val time: PvTime, val title: String, val text: String? = null, val tone: String? = null, val icon: String? = null, val who: String? = null)
data class PvStep(val id: String, val title: String, val status: String, val note: String? = null)
data class PvChartSeries(val name: String, val values: List<Float>, val series: Int? = null)

/** 1.13 新节点, 与协议 VIEW_V113_TYPES 一一对应。 */
sealed interface PvV113 : PvNode {
    data class Metric(val label: String, val value: String, val unit: String? = null, val delta: PvBadge? = null, val spark: List<Float> = emptyList(), val hint: String? = null, val tone: String? = null) : PvV113
    data class Meter(val value: Float, val max: Float? = null, val label: String? = null, val tone: String? = null, val segments: List<PvMeterSeg> = emptyList()) : PvV113
    data class Status(val text: String, val tone: String? = null, val live: Boolean = false, val hint: String? = null) : PvV113
    data class Badges(val items: List<PvBadge>) : PvV113
    data class Segmented(val seg: PvSeg) : PvV113
    data class Kbd(val keys: List<String>, val label: String? = null) : PvV113
    data class Code(val code: String, val lang: String? = null, val title: String? = null, val maxLines: Int? = null, val copy: Boolean = true) : PvV113
    data class Copy(val label: String, val value: String, val mask: Boolean = false) : PvV113
    data class Timeline(val items: List<PvTimelineItem>, val peek: Int? = null, val empty: String? = null) : PvV113
    data class Steps(val items: List<PvStep>) : PvV113
    data class Avatars(val items: List<PvAvatarRef>, val max: Int? = null, val label: String? = null) : PvV113
    data class Chart(val kind: String, val labels: List<String>, val series: List<PvChartSeries>, val unit: String? = null, val height: Int? = null, val title: String? = null) : PvV113
    data class Md(val text: String) : PvV113
    data class Toolbar(val actions: List<PvAction> = emptyList(), val seg: PvSeg? = null, val search: PvSearch? = null) : PvV113
    data class Columns(val cols: Int, val nodes: List<PvNode>) : PvV113
}

// 步骤四态的字与语气, 同协议 VIEW_STEP_STATE
val PV_STEP_STATE: Map<String, Pair<String, KitTone>> = mapOf(
    "done" to ("完成" to KitTone.Success),
    "current" to ("进行中" to KitTone.Primary),
    "todo" to ("待办" to KitTone.Muted),
    "error" to ("出错" to KitTone.Danger),
)
private const val MORE = "更多"
private const val MORE_ICON = "ellipsis"

/** 画人: 宿主可换成按账号取真头像 (App 的 PersonFace); 默认有 uid 画中性人形, 只有名字画非账号兜底。 */
val LocalPvFace = staticCompositionLocalOf<@Composable (uid: String?, name: String, size: Dp) -> Unit> {
    { uid, name, size -> KitAvatar(uid ?: name, size, if (uid != null) Face.Person(null) else Face.Other()) }
}

/** 画一段 Markdown: 宿主可换成 App 消息同一套 (MarkdownText: 行内粗斜体与代码, 链接可点, 分隔线); 默认 KitMarkdown 子集。 */
val LocalPvMarkdown = staticCompositionLocalOf<@Composable (text: String) -> Unit> { { KitMarkdown(it) } }

/** 外面已经是卡片 (区块): 指标卡与计量条不再自带卡片, 同 Web InCardCtx。 */
internal val LocalPvInCard = compositionLocalOf { false }

@Composable
internal fun PvInCard(content: @Composable () -> Unit) = CompositionLocalProvider(LocalPvInCard provides true, content = content)

private fun tag(b: PvBadge) = KitTag(b.text, kitTone(b.tone).takeIf { it != KitTone.Default } ?: KitTone.Muted, b.live)

/** 行首: 图标, 头像或语气点。 */
@Composable
internal fun PvLeadView(l: PvLead) {
    val c = Aioa.colors
    when (l) {
        is PvLead.Glyph -> Icon(l.icon, c.textSecondary, 18.dp)
        is PvLead.Avatar -> LocalPvFace.current(l.uid, l.name, 32.dp)
        is PvLead.Tone -> Dot(kitTone(l.tone).color(c.textSecondary))
    }
}

/** 分段: 选了就用 action 提交 { [id]: value } (同 auto 表单), 先选上, 失败退回。 */
@Composable
private fun PvSegView(s: PvSeg) {
    val host = LocalPvHost.current
    var v by remember(s.value) { mutableStateOf(s.value) }
    KitSegmentView(s.items.map { KitSegItem(it.value, it.label, it.icon, it.count) }, v, { x ->
        val was = v
        v = x
        host.act(s.action, mapOf(s.id to x)) { ok -> if (!ok) v = was }
    }, label = s.label)
}

/** 段头右侧 (section.actions + menu): 至多 3 个小按钮, 再一个 ⋯ 菜单。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PvHeadActions(actions: List<PvAction>, menu: List<PvAction>) {
    if (actions.isEmpty() && menu.isEmpty()) return
    val host = LocalPvHost.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        actions.forEach { PvActionOne(it, host, small = true) }
        if (menu.isNotEmpty()) PvMenuButton(PvAction("menu", MORE, icon = MORE_ICON, menu = menu), host)
    }
}

/** 一个动作: pop 弹只读底部弹层, 有菜单或确认键文字走下拉 / 确认, 其余普通按钮。 */
@Composable
internal fun PvActionOne(a: PvAction, host: PvHost, small: Boolean = false) = when {
    a.pop.isNotEmpty() -> PvPop(a)
    a.menu.isNotEmpty() || a.alt != null || a.yes != null -> PvMenuButton(a, host)
    else -> KitButtonView(pvButton(a, host), small = small)
}

/** 只读弹出 (action.pop): 点按钮从底部弹出插件给的节点, 不执行 call。 */
@Composable
internal fun PvPop(a: PvAction) = KitSheet(a.label, icon = a.icon) { PvNodes(a.pop) }

/** section 的 1.13 头部: KitBlock 的头只有图标与数字计数, 标签与右上动作放在块内第一行。 */
@Composable
internal fun PvHeadSection(n: PvNode.Section) {
    val count = n.count?.toIntOrNull() ?: 0
    val title = if (n.count != null && count == 0) "${n.title} · ${n.count}" else n.title
    KitBlock(title, icon = n.icon, count = count) {
        if (n.badge != null || n.actions.isNotEmpty() || n.menu.isNotEmpty()) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.weight(1f)) { n.badge?.let { KitBadge(listOf(tag(it))) } }
            PvHeadActions(n.actions, n.menu)
        }
        PvInCard { PvNodes(n.nodes) }
    }
}

internal fun PvNode.Section.hasHead() = icon != null || badge != null || count != null || actions.isNotEmpty() || menu.isNotEmpty()

/** kv 的 1.13: 安卓只有手机宽度, grid / inline 都画 KitFacts; 带 copy 的格子下面一排复制按钮。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PvKv(n: PvNode.Kv) {
    val copies = n.items.filter { it.copy && it.value != null }
    if (copies.isEmpty()) return KitFacts(facts(n.items))
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        KitFacts(facts(n.items))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { copies.forEach { KitCopy(it.value.orEmpty(), label = "复制${it.label}") } }
    }
}

/** empty 的 1.13: 图标与一个动作; 标题并进说明 (KitQuiet 只有一行字)。 */
@Composable
internal fun PvEmpty(n: PvNode.Empty) {
    val host = LocalPvHost.current
    val tone = kitTone(n.tone).takeIf { it != KitTone.Default } ?: KitTone.Muted
    KitQuiet(n.title?.let { "$it: ${n.text}" } ?: n.text, icon = n.icon ?: "inbox", tone = tone, action = n.action?.let { a -> { KitActions(listOf(pvButton(a, host)), small = true) } })
}

/** 一个 1.13 新节点 -> 同名 Kit 件 (协议 ui-kit.ts)。 */
@Composable
internal fun PvV113View(n: PvV113) {
    val host = LocalPvHost.current
    val card = LocalPvInCard.current
    when (n) {
        is PvV113.Metric -> KitMetric(n.label, n.value, unit = n.unit, delta = n.delta?.let { KitTag(it.text, kitTone(it.tone)) }, spark = n.spark, hint = n.hint, tone = kitTone(n.tone), plain = card)
        is PvV113.Meter -> KitMeter(n.value, max = n.max ?: 100f, label = n.label, tone = kitTone(n.tone), segments = n.segments.map { KitMeterPart(it.value, kitTone(it.tone), it.label) }, plain = card)
        is PvV113.Status -> KitBadge(n.text, tone = kitTone(n.tone), live = n.live, hint = n.hint)
        is PvV113.Badges -> KitBadge(n.items.map(::tag))
        is PvV113.Segmented -> PvSegView(n.seg)
        is PvV113.Kbd -> KitKbd(n.keys, label = n.label)
        is PvV113.Code -> KitCode(n.code, lang = n.lang, title = n.title, maxLines = n.maxLines, copy = n.copy)
        is PvV113.Copy -> KitCopyView(n.label, n.value, mask = n.mask)
        is PvV113.Timeline -> KitTimeline(n.items.map { KitTimelineItem(it.id, timeText(it.time), it.title, it.text, kitTone(it.tone), it.icon, it.who) }, peek = n.peek ?: KIT_PEEK, empty = n.empty)
        is PvV113.Steps -> KitStepList(n.items.map { KitStepItem(it.id, it.title, it.status, it.note) }, PV_STEP_STATE)
        is PvV113.Avatars -> {
            val face = LocalPvFace.current
            KitAvatars(n.items.mapIndexed { i, a -> KitAvatarItem("${a.uid ?: a.name}-$i", a.name) { s -> face(a.uid, a.name, s) } }, max = n.max ?: n.items.size, label = n.label)
        }
        is PvV113.Chart -> {
            val chart = @Composable { KitChart(n.kind, n.labels, n.series.map { KitChartSeries(it.name, it.values, it.series) }, unit = n.unit, height = n.height) }
            if (n.title != null) KitBlock(n.title) { chart() } else chart()
        }
        is PvV113.Md -> LocalPvMarkdown.current(n.text)
        is PvV113.Toolbar -> KitToolbar(
            search = n.search?.let { s -> KitSearch(s.placeholder, s.value) { q -> host.act(s.action, mapOf(s.id to q)) {} } },
            segment = n.seg?.let { s -> { PvSegView(s) } },
            actions = n.actions.takeIf { it.isNotEmpty() }?.let { a -> { Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { a.forEach { PvActionOne(it, host, small = true) } } } },
        )
        is PvV113.Columns -> KitColumns(n.cols, n.nodes.map { c -> @Composable { PvNodes(listOf(c)) } })
    }
}
