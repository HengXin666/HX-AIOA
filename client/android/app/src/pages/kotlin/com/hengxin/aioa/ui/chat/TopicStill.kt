package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import com.hengxin.aioa.kit.StillChatSkin
import com.hengxin.hxui.HxCheck
import com.hengxin.hxui.HxCheckItem
import com.hengxin.hxui.HxChecklist
import com.hengxin.hxui.HxContextBar
import com.hengxin.hxui.HxMotion
import com.hengxin.hxui.HxOwnerRow
import com.hengxin.hxui.HxQuote
import com.hengxin.hxui.HxResult
import com.hengxin.hxui.HxResultList
import com.hengxin.hxui.HxSection
import com.hengxin.hxui.HxStages
import com.hengxin.hxui.KitOverlay
import com.hengxin.hxui.KitOverlayKind
import com.hengxin.hxui.Point
import com.hengxin.hxui.SheetMetrics
import com.hengxin.hxui.pointerTap
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

// 议题线的静画法 (#2534, 新稿 v5): 群聊顶部议题条, 议题页证据链; 只调 HX-UI-KT 的聊天件, 数据仍是 TopicTrackData

private const val MINUTE = 60_000L
// 阶段条的进度头越过当前阶段名一点, 同新稿
private const val STAGE_LEAD = 0.09f
private const val TEST_NONE = "—"
private const val TEST_UNDONE = "没做"
// 弹层收回是 page 弹簧, 等它落定再拆窗口层
private val LEAVE_MS = (HxMotion.SHEET_RISE_MS + HxMotion.SHEET_FALL_MS).toLong()

object TopicStill {
    private const val NO = "no"

    /** 四段: 在做, 等你 / 等外部, 待验收, 已结; 没有结构化状态时按议题开没开。 */
    fun stages(t: Topic): Pair<List<String>, Int> {
        val s = t.track.state
        val wait = if (s == TopicStage.WaitExternal) "等外部" else "等你"
        val i = when (s) {
            TopicStage.Doing -> 0
            TopicStage.WaitOwner, TopicStage.WaitExternal -> 1
            TopicStage.Verify -> 2
            TopicStage.Closed -> 3
            null -> if (t.open) 0 else 3
        }
        return listOf(TopicStage.Doing.text, wait, TopicStage.Verify.text, TopicStage.Closed.text) to i
    }

    fun fraction(current: Int, n: Int): Float = if (current >= n - 1) 1f else (current + 1f) / n + STAGE_LEAD

    fun status(t: Topic): String = t.track.state?.text ?: t.status.text

    /** "验收 1/3"; 没写验收时不给。 */
    fun progress(t: Topic): String? = t.track.acceptance.takeIf { it.isNotEmpty() }?.let { a -> "验收 ${a.count { it.passes == TopicTrack.PASS_YES }}/${a.size}" }

    /** 议题页副行 (同 v5): "AIOA 开发群 · 开于 1 月 1 日 00:12"。 */
    fun pageSub(group: String, t: Topic, now: Long, zone: ZoneId = ZoneId.systemDefault()): String =
        listOf(group, "开于 ${dateText(t.at, now, zone)}").filter { it.isNotEmpty() }.joinToString(" · ")

    /** "1 月 1 日 00:12"; 和 now 不在同一年的带年份。 */
    fun dateText(at: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val d = Instant.ofEpochMilli(at).atZone(zone)
        val year = if (d.year != Instant.ofEpochMilli(now).atZone(zone).year) "${d.year} 年 " else ""
        return "$year${d.monthValue} 月 ${d.dayOfMonth} 日 %02d:%02d".format(Locale.ROOT, d.hour, d.minute)
    }

    /** 原话的出处: "你 · 1 月 1 日 00:10"; 取不到那条的时间时写序号。 */
    fun cite(s: TopicSource, at: Long?, now: Long, zone: ZoneId = ZoneId.systemDefault()): String =
        listOf(s.by, at?.let { dateText(it, now, zone) } ?: "#${s.seq}").filter { it.isNotEmpty() }.joinToString(" · ")

    /** 协作分段的轮数: "轮数 7 / 20"; 没设预算时不写。 */
    fun rounds(t: Topic): String? = t.track.budget?.takeIf { it.turns > 0 }?.let { "轮数 ${it.usedTurns} / ${it.turns}" }

    /** "租约还剩 42 分钟 · 18 分钟前有进展"。 */
    fun ownerSub(t: Topic, now: Long): String {
        val o = t.track.owner ?: return ""
        val lease = when {
            o.lease <= 0 -> "没设租约"
            o.lease > now -> "租约还剩 ${maxOf(1L, (o.lease - now) / MINUTE)} 分钟"
            else -> "租约已过期 ${maxOf(1L, (now - o.lease) / MINUTE)} 分钟"
        }
        val last = t.track.lastProgressAt.takeIf { it > 0 }?.let { "${Topics.ago(it, now)}有进展" }
        return listOfNotNull(lease, last).joinToString(" · ")
    }

    /** 一条验收 (#2548): 状态, 来源一句 (验证: 名 · 来自协作 线程 接受 #seq), 何时, 证据。 */
    fun check(a: TopicAccept, now: Long, label: String = a.text): HxCheckItem {
        val state = when (a.passes) { TopicTrack.PASS_YES -> HxCheck.Pass; NO -> HxCheck.Fail; else -> HxCheck.Pending }
        val at = a.at.takeIf { it > 0 && now > 0 }?.let { Topics.ago(it, now) }
        return HxCheckItem(label, state, listOfNotNull(TopicTrack.acceptSource(a).ifEmpty { null }, at, a.evidence).joinToString(" · ").ifEmpty { null })
    }

    fun checks(t: Topic, now: Long = 0L): List<HxCheckItem> = t.track.acceptance.map { check(it, now) }

    /** 交付按 PR, 提交, 部署, 实测排; 没实测时补一行淡的 "实测 — 没做" (证据链缺这一环)。 */
    fun deliveries(t: Topic, onUrl: (String) -> Unit): List<HxResult> {
        val order = TopicTrack.DELIVERY_TEXT.keys.toList()
        val rows = t.track.delivery.sortedBy { order.indexOf(it.kind).let { i -> if (i < 0) order.size else i } }
            .map { d -> HxResult(d.kindText, d.ref, d.state, onClick = d.url?.let { u -> { onUrl(u) } }) }
        val tested = t.track.delivery.any { it.kind == TopicTrack.TEST }
        return if (tested) rows else rows + HxResult(TopicTrack.DELIVERY_TEXT.getValue(TopicTrack.TEST), TEST_NONE, TEST_UNDONE, dim = true)
    }
}

/** 切点 ui.chat.topic.stream 上群聊顶部的议题条: 编号, 标题, 状态, 验收进度; 点开进议题页。 */
@Composable
fun TopicBarView(t: Topic, onOpen: () -> Unit) = Point(Topics.POINT_STREAM) {
    HxContextBar("#${t.id}", t.title, TopicStill.status(t), progress = TopicStill.progress(t), onClick = onOpen)
}

/**
 * 静下群流里的议题变化 (议题管家 发的): 同页顶那条议题条, 但贴齐名字列占满这一行; 条自带的左右 16 外边距是给页顶用的,
 * 群流里行本身已有边距, 再留就把标题挤到约 10 个字截断。
 */
@Composable
fun TopicEventView(t: Topic, onOpen: () -> Unit) = Point(Topics.POINT_STREAM) {
    HxContextBar("#${t.id}", t.title, TopicStill.status(t), Modifier.bleed(BAR_INSET), progress = TopicStill.progress(t), onClick = onOpen)
}

// HxContextBar 的左右外边距
private val BAR_INSET = 16.dp

/** 向左右各伸出 d: 子件按加宽的约束量, 摆回原位置, 抵掉它自带的外边距。 */
private fun Modifier.bleed(d: Dp) = layout { m, c ->
    val e = d.roundToPx() * 2
    val p = m.measure(c.copy(minWidth = c.minWidth + e, maxWidth = if (c.hasBoundedWidth) c.maxWidth + e else c.maxWidth))
    layout(maxOf(p.width - e, 0), p.height) { p.place(-e / 2, 0) }
}

/**
 * 切点 ui.topic.card.chain 的 core: 议题页证据链 (同新稿 v5 议题页): 阶段条, 负责人行, 原话, 验收, 交付, 协作;
 * 缺的环写成未验 / 没做, 不另起红色标签。threads 是协作分段, 由调用方给。
 */
@Composable
fun TopicEvidence(
    t: Topic, now: Long, onRef: (Long) -> Unit, onUrl: (String) -> Unit, face: TopicFace, threads: (@Composable ColumnScope.() -> Unit)? = null,
    atOf: (Long) -> Long? = { null }, onReassign: (() -> Unit)? = null,
) =
    Point(TopicTrack.POINT_CHAIN) {
        Column(Modifier.fillMaxWidth()) {
            val (names, current) = TopicStill.stages(t)
            HxStages(names, current, TopicStill.fraction(current, names.size))
            t.track.owner?.let { o ->
                HxOwnerRow("${o.name} 负责", TopicStill.ownerSub(t, now), action = onReassign?.let { REASSIGN }, onAction = onReassign, avatar = { face(TopicPerson(o.id, o.name, agent = ':' in o.id), OWNER_FACE) })
            }
            t.track.source.firstOrNull()?.let { s ->
                HxQuote("“${s.quote.ifEmpty { "#${s.seq}" }}”", Modifier.padding(bottom = 6.dp).pointerTap { onRef(s.seq) }, cite = TopicStill.cite(s, atOf(s.seq), now))
            }
            val checks = TopicStill.checks(t, now)
            HxSection("验收", meta = if (checks.isEmpty()) TopicTrack.UNSET else "${checks.count { it.state == HxCheck.Pass }} / ${checks.size} 通过") {
                if (checks.isNotEmpty()) HxChecklist(checks)
            }
            val rows = TopicStill.deliveries(t, onUrl)
            HxSection("交付", meta = "${rows.size} 项", last = threads == null) { HxResultList(rows, framed = false) }
            threads?.invoke(this)
        }
    }

private val OWNER_FACE = 36.dp
const val REASSIGN = "换人"

/**
 * 铺满窗口的一层, 给从某一行升起的弹层 (HxRiseSheet / HxRisePage) 用: 页面里的件被父布局裁着, 弹层要画在窗口根上;
 * open 变假后留到退场动画放完再拆。返回键与点遮罩都交给 onDismiss。
 * 窗口根上的 Popup: 议题页从议题条长出来, 锚点坐标同页面。底部弹层用 StillSheet。
 */
@Composable
fun RiseLayer(open: Boolean, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    var shown by remember { mutableStateOf(open) }
    LaunchedEffect(open) {
        if (open) shown = true
        else { delay(LEAVE_MS); shown = false }
    }
    if (!shown && !open) return
    Popup(popupPositionProvider = WindowRoot, onDismissRequest = onDismiss, properties = PopupProperties(focusable = true)) { content() }
}

/**
 * 静皮的升起弹层 (线程弹层, 在干活, #2559): 叠加层只用 KitOverlay (overlay-nav.md), Rise 是单独的窗口层, 实底, 遮罩盖满整窗含状态栏;
 * top 是顶边在状态栏下多远 (默认线程弹层 68), null 按内容高贴底 (在干活); 返回键, 点遮罩, 下拉都关, 退场动画放完再调 onDismiss。面, 遮罩, 内容都是静皮。
 */
@Composable
fun StillSheet(open: Boolean, onDismiss: () -> Unit, top: Dp? = SheetMetrics.THREAD_TOP, content: @Composable ColumnScope.() -> Unit) {
    if (open) KitOverlay(onDismiss, KitOverlayKind.Rise, skin = StillChatSkin, top = top, content = content)
}

private object WindowRoot : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset = IntOffset.Zero
}
