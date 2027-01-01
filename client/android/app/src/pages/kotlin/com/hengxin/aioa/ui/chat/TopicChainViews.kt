package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text
import com.hengxin.hxui.kitToast
import com.hengxin.hxui.pointerTap
import kotlinx.coroutines.launch

// 议题卡证据链 (#2423, 切点 ui.topic.card.chain, 同 Web topic/TopicChain.tsx): 原话 → 验收 → 负责人 → 交付 → 实测, 缺环标红写缺什么, 点一环看明细

/** 状态五选一 (在做 / 等主人 / 等外部 / 待验收 / 已结); 进已结被服务端拒时把原因弹出来。 */
@Composable
fun TopicStateChips(t: Topic, enabled: Boolean, onSave: suspend (TopicField, String) -> Unit) {
    val scope = rememberCoroutineScope()
    KitChips(
        TopicStage.entries, { it == t.track.state }, { it.text },
        { s -> if (enabled && s != t.track.state) scope.launch { runCatching { onSave(TopicField.State, s.wire) }.onFailure { kitToast("${it.message}", error = true) } } },
        wrap = true,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TopicChainView(t: Topic, now: Long, onRef: (Long) -> Unit, onUrl: (String) -> Unit) = Point(TopicTrack.POINT_CHAIN) {
    val c = Aioa.colors
    var open by remember { mutableStateOf<String?>(null) }
    val chain = TopicTrack.chain(t.track, now)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            chain.forEachIndexed { i, l ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (i > 0) Icon("chevron-right", c.textSecondary, 12.dp)
                    Row(Modifier.pointerTap { open = if (open == l.key) null else l.key }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        val tone = if (l.ok) KitTone.Success else KitTone.Danger
                        KitTagChip(KitTag(l.label, tone), if (l.ok) c.success else c.danger)
                        Text(l.text, if (l.ok) c.textSecondary else c.danger, 12)
                    }
                }
            }
        }
        open?.let { ChainDetail(t, it, now, onRef, onUrl) }
    }
}

@Composable
private fun ChainDetail(t: Topic, key: String, now: Long, onRef: (Long) -> Unit, onUrl: (String) -> Unit) {
    val tr = t.track
    when (key) {
        "source" -> if (tr.source.isEmpty()) KitQuiet(TopicTrack.UNSET) else KitRowGroup {
            tr.source.forEach { s -> KitRow(s.quote.ifEmpty { "#${s.seq}" }, listOf(s.by, "#${s.seq}").filter { it.isNotEmpty() }.joinToString(" · "), onClick = { onRef(s.seq) }) }
        }
        "acceptance" -> if (tr.acceptance.isEmpty()) KitQuiet(TopicTrack.UNSET) else KitRowGroup {
            tr.acceptance.forEach { a ->
                val tone = when (a.passes) { TopicTrack.PASS_YES -> KitTone.Success; "no" -> KitTone.Danger; else -> KitTone.Muted }
                KitRow(a.text, listOfNotNull(TopicTrack.acceptSource(a).ifEmpty { null }, a.at.takeIf { it > 0 }?.let { Topics.ago(it, now) }, a.evidence?.let { "证据: $it" }).joinToString(" · "), tags = listOf(KitTag(a.passText, tone)), subLines = 2)
            }
        }
        "owner" -> tr.owner?.let { o ->
            val over = o.lease in 1..now
            val lease = if (o.lease > 0) "${if (over) "租约已过期" else "租约到"} ${Topics.ago(o.lease, now)}" else "没设租约"
            KitRowGroup { KitRow(o.name, lease + (o.parent?.let { " · ${if (over) "已回到" else "过期交回"} $it" } ?: ""), tags = if (over) listOf(KitTag("过期", KitTone.Danger)) else emptyList()) }
        } ?: KitQuiet(TopicTrack.UNSET)
        else -> {
            val list = tr.delivery.filter { (it.kind == TopicTrack.TEST) == (key == TopicTrack.TEST) }
            if (list.isEmpty()) KitQuiet(TopicTrack.UNSET) else KitRowGroup {
                list.forEach { d -> KitRow("${d.kindText} ${d.ref}", Topics.ago(d.at, now), tags = listOf(KitTag(d.state)), onClick = d.url?.let { u -> { onUrl(u) } }) }
            }
        }
    }
}
