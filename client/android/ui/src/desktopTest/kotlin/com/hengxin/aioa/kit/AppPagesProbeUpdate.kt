package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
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
import com.hengxin.hxui.*

// 复刻 app/.../ui/res/ProbeUpdateBar.kt 与 ResTiles.kt 主机砖 (#488 #519); 数据走 App 同一份 UpdOffer / UpdRun / ProbeHost
private val HOSTS = listOf(
    ProbeHost("nas-01", true, PROBE_VERSION - 2), ProbeHost("vps", true, PROBE_VERSION - 1),
    ProbeHost("gpu-01", false, PROBE_VERSION - 1), ProbeHost("pi", true, null, legacy = true),
)
private val LOADS = mapOf("nas-01" to listOf(23.0, 61.0, 72.0), "vps" to listOf(8.0, 44.0, 35.0), "pi" to listOf(15.0, 38.0, 52.0))
private val OFFER = UpdOffer.of(HOSTS)!!
private val READY = OFFER.ready.map { it.subject }
private fun label(s: String) = HOSTS.first { it.subject == s }.label

// 一键更新只发可一键更新的 (NAS-01, VPS), 与 "一键更新 (2)" 和进度 x/2 对得上
private val RUNNING = UpdRun.start(READY, 0)
    .onStatus(ProbeStatus("nas-01", UpdState.RESTART))
    .onStatus(ProbeStatus("vps", UpdState.DOWNLOAD, 4, 9))
private val FINISHED = UpdRun.start(READY, 0)
    .onStatus(ProbeStatus("vps", UpdState.ERROR, err = "校验失败"))
    .check(mapOf("nas-01" to ProbeHost("nas-01", true, PROBE_VERSION)), PROBE_UPDATE_TIMEOUT_MS / 2)
private val SINGLE = UpdRun.start(listOf("vps"), 0).onStatus(ProbeStatus("vps", UpdState.RESTART))

@Composable
private fun HostSection(bar: @Composable () -> Unit = {}, over: @Composable BoxScope.() -> Unit = {}) {
    val c = Aioa.colors
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.align(Alignment.TopCenter).widthIn(max = PAGE_MAX).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 8.dp)) {
            PageBar("资源", {})
            SectionTitle("主机 · 4 台", action = "添加", top = SECTION_FIRST)
            Box(Modifier.padding(bottom = 8.dp)) { bar() }
            AdaptiveGrid(HOSTS.withIndex().toList(), minCell = 156.dp, gap = 8.dp, minCols = 2) { (i, h) ->
                Panel(Modifier.fillMaxWidth().heightIn(min = 120.dp).alpha(if (h.online) 1f else 0.55f)) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("%02d %s".format(i + 1, h.label), c.text, 11, Modifier.weight(1f), FontWeight.SemiBold)
                            h.mark?.let { SoftTag(it, c.warning) }
                            if (h.online) LiveDot(c.success, 6.dp)
                        }
                        if (!h.online) Text("离线 · 3 小时前", c.textSecondary, 12)
                        else LOADS[h.subject].orEmpty().zip(listOf("CPU", "内存", "磁盘")).forEach { (v, name) ->
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(name, c.textSecondary, 12, Modifier.width(30.dp))
                                Meter((v / 100).toFloat(), c.text, Modifier.weight(1f).height(8.dp), segments = 5)
                                Text("${v.toInt()}%", c.text, 12, Modifier.width(36.dp))
                            }
                        }
                    }
                }
            }
        }
        over()
    }
}

/** 主机长按菜单 (同 MetricsPage hostMenu): 主账号才有 更新探针 与 自动更新 */
@Composable
private fun BoxScope.HostMenu(owner: Boolean) = GlassMenuPreview(Modifier.align(Alignment.TopEnd).padding(top = 260.dp, end = 24.dp), width = 200.dp) {
    GlassMenuItem("复制主机名", {})
    GlassMenuItem("复制 IP", {})
    GlassMenuItem("打开终端", {})
    if (owner) {
        GlassMenuItem("更新探针", {})
        GlassMenuItem("开启自动更新", {})
    }
    GlassMenuItem("删除主机", {}, danger = true)
}

/** 同 OfferNotice: 三类主机点名, 台数之和是标题 */
@Composable
fun ProbeOfferShot() = HostSection(bar = { OfferBar() })

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OfferBar() {
    KitNotice(OFFER.lines.joinToString("\n"), KitTone.Primary, title = OFFER.title, icon = "download") {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("一键更新 (${OFFER.ready.size})", {}, size = HxButtonSize.Sm, icon = "download")
            HxButton("复制 ${OFFER.legacyNames} 的更新命令", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "copy")
            HxButton("稍后", {}, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "x")
        }
    }
}

@Composable
fun ProbeRunShot() = HostSection(bar = { RunNoticeShot(RUNNING) })

@Composable
fun ProbeDoneShot() = HostSection(bar = { RunNoticeShot(FINISHED) })

/** 主账号长按 VPS: 菜单里有 更新探针 */
@Composable
fun ProbeMenuShot() = HostSection(bar = { OfferBar() }, over = { HostMenu(owner = true) })

/** 单台 更新探针 后: 同一条进度 (0/1), 另弹一句重启提示 */
@Composable
fun ProbeSingleShot() {
    remember { kitToast("${label("vps")} 新版已就绪, 正在重启") }
    HostSection(bar = { RunNoticeShot(SINGLE) }, over = { KitToastHost() })
}

/** 非主账号: 没有提示条, 长按菜单没有 更新探针 / 自动更新; 主机卡的旧版小标照常 */
@Composable
fun ProbeGuestShot() = HostSection(over = { HostMenu(owner = false) })

/** 同 RunNotice */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RunNoticeShot(run: UpdRun) {
    val c = Aioa.colors
    val tone = if (!run.over) KitTone.Primary else if (run.failed > 0) KitTone.Warning else KitTone.Success
    val text = if (!run.over) "下载自检通过才切换, 失败保留旧版; 重启几秒, 打开的终端会断开; 可以离开这页" else if (run.failed > 0) "失败的主机旧版照常在线, 可以重试" else "都已是 v$PROBE_VERSION"
    KitNotice(text, tone, title = run.title, icon = if (run.over) null else "download") {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) { ProgressBar(run.percent / 100f) }
            Text("${run.percent}%", c.textSecondary, 12, Modifier.width(40.dp))
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            run.items.forEach { u -> SoftTag("${label(u.subject)} · ${u.text}", stateColor(u.state)) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (run.over && run.failed > 0) HxButton("重试失败的", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "rotate-cw")
            HxButton(if (run.over) "关闭" else "隐藏", {}, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "x")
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
