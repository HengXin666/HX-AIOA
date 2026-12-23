package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.border
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

// 需要你看点过来时卡片描的那一圈的圆角 (同 KitAgentCard)
private val FLASH_RADIUS = 16.dp

// 插件界面 1.3 (#612) 的 Agent 节点 -> Kit 件 (KitAgent.kt), 只做映射; 与 Web pview/ViewAgent.tsx 同规则
private const val FAILED_ACT = "没有成功, 再试一次"

@Composable
private fun whenText(t: PvTime?): String? = t?.let { (it.label ?: "") + timeText(it) }

/** 一行: 右侧优先时刻, 没有时刻才是 note; 有时刻时 note 接在正文后。 */
@Composable
private fun line(l: PvLine?): KitLine? = l?.let {
    KitLine(it.text, it.label, if (it.time != null) it.note else null, kitTone(it.tone), whenText(it.time) ?: it.note)
}

/** 常显的中性小按钮 (#612): 写了 confirm 的先弹 KitConfirm (问句是标题, 其余是后果, danger 时确认键红), 执行中禁用。 */
@Composable
internal fun PvQuietButton(a: PvAction) {
    val host = LocalPvHost.current
    var busy by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    val run: () -> Unit = {
        busy = true
        host.act(a, null) { busy = false }
    }
    HxButton(a.label, { if (a.confirm != null) asking = true else run() }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = a.icon, enabled = !busy)
    a.confirm?.let { text ->
        val (title, desc) = PvFmt.confirmParts(text, a.label)
        KitConfirm(asking, title, onConfirm = {
            val ok = suspendCancellableCoroutine { k -> host.act(a, null) { k.resume(it) } }
            if (!ok) error(FAILED_ACT)
        }, onDismiss = { asking = false }, action = a.label, description = desc, danger = a.tone == "danger")
    }
}

/** 行尾常显的动作 (pin): 手机上排在行下, 换行排开。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PvPinned(actions: List<PvAction>) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { actions.forEach { PvQuietButton(it) } }
}

@Composable
internal fun PvCards(n: PvNode.Cards) {
    if (n.items.isEmpty()) {
        n.empty?.let { KitQuiet(it) }
        return
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val targets = LocalPvTargets.current
        n.items.forEach { c ->
            val (label, tone) = PvFmt.cardState(c.state)
            val req = remember(c.id) { BringIntoViewRequester() }
            DisposableEffect(c.id) {
                targets.reqs[c.id] = req
                onDispose { if (targets.reqs[c.id] === req) targets.reqs.remove(c.id) }
            }
            val ring = if (targets.flash == c.id) Modifier.border(2.dp, Aioa.colors.accent, RoundedCornerShape(FLASH_RADIUS)) else Modifier
            KitAgentCard(
                c.title, KitTag(label, kitTone(tone)), Modifier.bringIntoViewRequester(req).then(ring), prefix = c.prefix, fresh = c.fresh?.let { KitTag(it.text, kitTone(it.tone ?: "primary")) },
                series = c.series, plan = c.plan?.let { Triple(it.i, it.n, it.step) }, ckpt = line(c.ckpt), now = line(c.now), err = line(c.err), facts = facts(c.facts),
                actions = if (c.actions.isEmpty()) null else ({ c.actions.forEach { PvQuietButton(it) } }),
                fold = c.fold, detail = if (c.detail.isEmpty()) null else ({ PvNodes(c.detail) }),
            )
        }
    }
}

@Composable
internal fun PvGroup(n: PvNode.Group) {
    KitGroup(n.title, icon = n.icon, badge = n.badge?.let { KitTag(it.text, kitTone(it.tone ?: "muted")) }, count = n.count) { PvNodes(n.nodes) }
}

@Composable
internal fun PvRail(n: PvNode.Rail) {
    val items = n.items.map { KitRailItem(it.id, timeText(it.time), it.text, it.label, kitTone(it.tone ?: "muted"), it.note, it.fresh) }
    KitRail(items, peek = n.peek ?: KIT_PEEK, empty = n.empty)
}

@Composable
internal fun PvAttention(n: PvNode.Attention) {
    val host = LocalPvHost.current
    val targets = LocalPvTargets.current
    val scope = rememberCoroutineScope()
    var ask by remember { mutableStateOf<PvAttnRow?>(null) }
    // 先滚到这个 Agent 的卡片, 再执行动作 (标为已看); 写了 confirm 的确认后再做 (#637)
    val run: (PvAttnRow) -> Unit = { r ->
        r.target?.let { t -> scope.launch { targets.reveal(t) } }
        r.action?.let { a -> host.act(a, null) {} }
    }
    val rows = n.rows.map { r ->
        val open: (() -> Unit)? = if (r.action == null && r.target == null) null else ({ if (r.action?.confirm != null) ask = r else run(r) })
        KitAttnRow(r.id, r.who, r.what, r.text, kitTone(r.tone ?: "warning"), whenText(r.time), open, arrow = r.target != null)
    }
    if (n.title != null) KitAttention(rows, title = n.title) else KitAttention(rows)
    val row = ask ?: return
    val a = row.action ?: return
    val (title, desc) = PvFmt.confirmParts(a.confirm.orEmpty(), a.label)
    KitConfirm(true, title, onConfirm = {
        val ok = suspendCancellableCoroutine { k -> host.act(a, null) { k.resume(it) } }
        if (!ok) error(FAILED_ACT)
        row.target?.let { t -> scope.launch { targets.reveal(t) } }
    }, onDismiss = { ask = null }, action = a.label, description = desc, danger = a.tone == "danger")
}

@Composable
internal fun PvDigest(n: PvNode.Digest) {
    KitDigest(n.title, facts(n.items), quiet = n.quiet, note = n.note, action = n.action?.let { a -> { PvQuietButton(a) } })
}
