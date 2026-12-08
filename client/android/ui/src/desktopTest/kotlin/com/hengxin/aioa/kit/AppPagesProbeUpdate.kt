package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.PROBE_UPDATE_TIMEOUT_MS
import com.hengxin.aioa.proto.PROBE_VERSION
import com.hengxin.aioa.proto.ProbeHost
import com.hengxin.aioa.proto.ProbeStatus
import com.hengxin.aioa.proto.UpdOffer
import com.hengxin.aioa.proto.UpdRun
import com.hengxin.aioa.proto.UpdState

// 复刻 app/.../ui/res/ProbeUpdateBar.kt (#488) 在资源站主机区顶上的三种样子; 数据走 App 同一份 UpdOffer / UpdRun
private const val TXT_HOW = "新版先在旁边下载并自检, 通过才切换, 失败就保留旧版; 切换时探针重启几秒, 正在打开的终端会断开。"
private val HOSTS = listOf(
    ProbeHost("nas-01", true, PROBE_VERSION - 2), ProbeHost("vps", true, PROBE_VERSION - 1),
    ProbeHost("gpu-01", false, PROBE_VERSION - 1), ProbeHost("pi", true, null, legacy = true),
)
private val RUNNING = UpdRun.start(listOf("nas-01", "vps", "edge"), 0)
    .onStatus(ProbeStatus("nas-01", UpdState.RESTART))
    .onStatus(ProbeStatus("vps", UpdState.DOWNLOAD, 4, 9))
private val FINISHED = UpdRun.start(listOf("nas-01", "vps", "edge"), 0)
    .onStatus(ProbeStatus("edge", UpdState.ERROR, err = "校验失败"))
    .check(mapOf("nas-01" to ProbeHost("nas-01", true, PROBE_VERSION), "vps" to ProbeHost("vps", true, PROBE_VERSION)), PROBE_UPDATE_TIMEOUT_MS / 2)

@Composable
private fun HostSection(bar: @Composable () -> Unit) {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        PageBar("资源", {})
        Column(Modifier.align(Alignment.CenterHorizontally).widthIn(max = PAGE_MAX).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 8.dp)) {
            SectionTitle("主机 · 4 台", action = "添加", top = SECTION_FIRST)
            Box(Modifier.padding(bottom = 8.dp)) { bar() }
            AdaptiveGrid(HOSTS, minCell = 156.dp, gap = 8.dp, minCols = 2) { h ->
                Panel(Modifier.fillMaxWidth().heightIn(min = 72.dp)) {
                    Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(h.subject.uppercase(), c.text, 11, Modifier.weight(1f), FontWeight.SemiBold)
                        if (h.online) LiveDot(c.success, 6.dp) else Text("离线", c.textSecondary, 12)
                    }
                }
            }
        }
    }
}

/** 同 OfferNotice: 有旧版探针, 一台离线, 一台早期探针。 */
@Composable
fun ProbeOfferShot() = HostSection {
    val offer = UpdOffer.of(HOSTS)!!
    val text = listOfNotNull(TXT_HOW, "其中 ${offer.offline} 台离线, 上线后再更新。", "${offer.legacy} 台是不认远程更新的早期探针, 要在那台机器上跑一次更新命令。").joinToString("\n")
    KitNotice(text, KitTone.Primary, title = offer.title) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("复制更新命令", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "copy")
            HxButton("全部更新 (${offer.ready.size})", {}, size = HxButtonSize.Sm, icon = "arrow-up")
        }
    }
}

@Composable
fun ProbeRunShot() = HostSection { RunNoticeShot(RUNNING) }

@Composable
fun ProbeDoneShot() = HostSection { RunNoticeShot(FINISHED) }

/** 同 RunNotice: 标题, 一行说明, 整体进度条与百分比, 每台一个阶段标签, 结束后重试 / 关闭。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RunNoticeShot(run: UpdRun) {
    val c = Aioa.colors
    val tone = if (!run.over) KitTone.Primary else if (run.failed > 0) KitTone.Warning else KitTone.Success
    val text = if (!run.over) "每台下载并自检后切换, 重启几秒; 可以离开这页。" else if (run.failed > 0) "失败的主机旧版照常在线, 可以重试。" else "全部回到新版本。"
    KitNotice(text, tone, title = run.title) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) { ProgressBar(run.percent / 100f) }
            Text("${run.percent}%", c.textSecondary, 12, Modifier.width(40.dp))
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            run.items.forEach { u -> SoftTag("${u.subject} · ${u.text}", stateColor(u.state)) }
        }
        if (run.over) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (run.failed > 0) HxButton("重试失败的", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "rotate-cw")
            HxButton("关闭", {}, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "x")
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
