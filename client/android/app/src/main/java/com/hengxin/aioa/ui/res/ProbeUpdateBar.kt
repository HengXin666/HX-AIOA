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
import com.hengxin.aioa.proto.PROBE_VERSION
import com.hengxin.aioa.proto.UpdOffer
import com.hengxin.aioa.proto.UpdRun
import com.hengxin.aioa.proto.UpdState
import com.hengxin.aioa.ui.MetricsState
import kotlinx.coroutines.delay

private const val TICK_MS = 1_000L
private val PCT_W = 40.dp
private const val ICON_UPDATE = "download"
private const val ICON_HIDE = "x"

/** 一键更新要外面做的事: 发更新 (主体列表), 重试失败的, 复制早期探针的更新命令 (参数是要去跑的主机名) */
class ProbeUpdateActions(val update: (List<String>) -> Unit, val retry: () -> Unit, val copyReinstall: (String) -> Unit)

/**
 * 资源站主机区顶上 (#488 #519, 对齐 Web ProbeUpdateBar, 只给主账号): 有旧版探针时点名三类主机并一键更新能远程更新的;
 * 更新中显示整体进度与每台的阶段, 完成后可重试失败的; 任何时候都能收起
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
    if (run != null) {
        if (state.hiddenBar != run.key) RunNotice(run, state::labelOf, act.retry, state::hideBar, modifier)
        return
    }
    val offer = UpdOffer.of(state.probeHosts()) ?: return
    if (state.hiddenBar != offer.key) OfferNotice(offer, act, state::hideBar, modifier)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OfferNotice(offer: UpdOffer, act: ProbeUpdateActions, hide: () -> Unit, modifier: Modifier = Modifier) {
    KitNotice(offer.lines.joinToString("\n"), KitTone.Primary, modifier, title = offer.title, icon = ICON_UPDATE) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (offer.ready.isNotEmpty()) HxButton("一键更新 (${offer.ready.size})", { act.update(offer.ready.map { it.subject }) }, size = HxButtonSize.Sm, icon = ICON_UPDATE)
            if (offer.legacy.isNotEmpty()) {
                val what = if (offer.legacy.size == 1) "复制 ${offer.legacyNames} 的更新命令" else "复制更新命令"
                HxButton(what, { act.copyReinstall(offer.legacyNames) }, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "copy")
            }
            HxButton("稍后", hide, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = ICON_HIDE)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RunNotice(run: UpdRun, label: (String) -> String, retry: () -> Unit, hide: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val tone = when {
        !run.over -> KitTone.Primary
        run.failed > 0 -> KitTone.Warning
        else -> KitTone.Success
    }
    val text = when {
        !run.over -> "下载自检通过才切换, 失败保留旧版; 重启几秒, 打开的终端会断开; 可以离开这页"
        run.failed > 0 -> "失败的主机旧版照常在线, 可以重试"
        else -> "都已是 v$PROBE_VERSION"
    }
    KitNotice(text, tone, modifier, title = run.title, icon = if (run.over) null else ICON_UPDATE) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) { ProgressBar((run.percent / PCT).toFloat()) }
            Text("${run.percent}%", c.textSecondary, 12, Modifier.width(PCT_W))
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            run.items.forEach { u -> SoftTag("${label(u.subject)} · ${u.text}", stateColor(u.state)) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (run.over && run.failed > 0) HxButton("重试失败的", retry, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "rotate-cw")
            HxButton(if (run.over) "关闭" else "隐藏", hide, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = ICON_HIDE)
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
