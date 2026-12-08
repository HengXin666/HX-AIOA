package com.hengxin.aioa.ui.res

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.ProgressBar
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.UpdOffer
import com.hengxin.aioa.proto.UpdRun
import com.hengxin.aioa.proto.UpdState
import com.hengxin.aioa.ui.MetricsState
import kotlinx.coroutines.delay

private const val TICK_MS = 1_000L
private const val PCT = 100f
private val PCT_W = 40.dp
private const val TXT_HOW = "新版先在旁边下载并自检, 通过才切换, 失败就保留旧版; 切换时探针重启几秒, 正在打开的终端会断开。"

/** 一键更新要外面做的事: 发更新 (主体列表), 重试失败的, 复制早期探针的更新命令。 */
class ProbeUpdateActions(val update: (List<String>) -> Unit, val retry: () -> Unit, val copyReinstall: () -> Unit)

/**
 * 资源站主机区顶上 (#488, 对齐 Web ProbeUpdateBar, 只给主账号): 有旧版探针时提示并一键全部更新;
 * 更新中显示整体进度与每台的阶段, 完成后可重试失败的或关掉。
 */
@Composable
internal fun ProbeUpdateBar(state: MetricsState, act: ProbeUpdateActions, modifier: Modifier = Modifier) {
    val run = state.run
    // 超时只有走钟才判得出来; 每秒对一次, 全部完成就停
    LaunchedEffect(run?.at, run?.over) {
        while (run != null && !run.over) {
            delay(TICK_MS)
            state.tick(System.currentTimeMillis())
        }
    }
    if (run != null) return RunNotice(run, act.retry, state::dismissUpdate, modifier)
    val offer = UpdOffer.of(state.probeHosts()) ?: return
    OfferNotice(offer, act, modifier)
}

@Composable
internal fun OfferNotice(offer: UpdOffer, act: ProbeUpdateActions, modifier: Modifier = Modifier) {
    val text = listOfNotNull(
        TXT_HOW,
        if (offer.offline > 0) "其中 ${offer.offline} 台离线, 上线后再更新。" else null,
        if (offer.legacy > 0) "${offer.legacy} 台是不认远程更新的早期探针, 要在那台机器上跑一次更新命令。" else null,
    ).joinToString("\n")
    KitNotice(text, KitTone.Primary, modifier, title = offer.title) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (offer.legacy > 0) HxButton("复制更新命令", act.copyReinstall, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "copy")
            if (offer.ready.isNotEmpty()) HxButton("全部更新 (${offer.ready.size})", { act.update(offer.ready) }, size = HxButtonSize.Sm, icon = "arrow-up")
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RunNotice(run: UpdRun, retry: () -> Unit, dismiss: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val tone = when {
        !run.over -> KitTone.Primary
        run.failed > 0 -> KitTone.Warning
        else -> KitTone.Success
    }
    val text = when {
        !run.over -> "每台下载并自检后切换, 重启几秒; 可以离开这页。"
        run.failed > 0 -> "失败的主机旧版照常在线, 可以重试。"
        else -> "全部回到新版本。"
    }
    KitNotice(text, tone, modifier, title = run.title) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) { ProgressBar(run.percent / PCT) }
            Text("${run.percent}%", c.textSecondary, 12, Modifier.width(PCT_W))
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            run.items.forEach { u -> SoftTag("${u.subject} · ${u.text}", stateColor(u.state)) }
        }
        if (run.over) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (run.failed > 0) HxButton("重试失败的", retry, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "rotate-cw")
            HxButton("关闭", dismiss, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "x")
        }
    }
}

@Composable
private fun stateColor(s: UpdState): Color {
    val c = Aioa.colors
    return when (s) {
        UpdState.SENDING -> c.textSecondary
        UpdState.DOWNLOAD, UpdState.RESTART -> c.accent
        UpdState.DONE -> c.success
        UpdState.ERROR -> c.danger
    }
}
