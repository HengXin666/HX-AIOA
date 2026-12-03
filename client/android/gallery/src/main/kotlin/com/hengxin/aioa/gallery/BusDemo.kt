package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BusDesk
import com.hengxin.aioa.kit.BusKey
import com.hengxin.aioa.kit.BusLens
import com.hengxin.aioa.kit.BusSize
import com.hengxin.aioa.kit.BusTopBar
import com.hengxin.aioa.kit.ButtonStyle
import com.hengxin.aioa.kit.CountChip
import com.hengxin.aioa.kit.Initial
import com.hengxin.aioa.kit.LensBar
import com.hengxin.aioa.kit.OfflineStrip
import com.hengxin.aioa.kit.TaskCard
import com.hengxin.aioa.kit.TaskCardData
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.kit.TaskPhase
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TrayHead
import com.hengxin.aioa.kit.TrayStrip
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.kit.rememberGlassState

// 布局 v2 S01 总线根 (layouts-v2-screens.md): 会话列表 + 镜头条 + 总线台; 托盘收起 / 展开两态, 离线一态。

private data class Row1(val name: String, val line: String, val time: String, val unread: Int = 0)

private val BUS_ROWS = listOf(
    Row1("运维群", "DSH 正在输入…", "12:03", 3),
    Row1("小王", "晚上一起看下那个 PR?", "11:40", 1),
    Row1("GitHub · aioa", "push main · fix: 退款回调重试", "10:41"),
    Row1("系统", "nas-probe 上报失败", "09:30", 2),
    Row1("日报", "昨日 48 条 · 摘要 ›", "08:00"),
    Row1("点子待办", "イデア: 已建 issue #121", "昨天"),
    Row1("家里服务器", "nas-01: 夜间备份完成, 用时 14 分钟", "昨天"),
    Row1("福利", "Steam 冬促清单已更新, 3 个史低", "周三"),
)

private val APPROVAL = TaskCardData(
    id = "restart", agent = "DSH", title = "请求执行 sudo systemctl restart api", phase = TaskPhase.Waiting, updated = "1 分钟前",
    summary = "目标 nas · /srv/api · main; 理由: 改了 api.service 的内存上限", question = "批准这一次?",
    options = listOf(TaskOption("once", "批准一次", ButtonStyle.Primary), TaskOption("no", "拒绝", ButtonStyle.Danger)), danger = true,
)

/** 参数用于截图时固定状态: expanded 托盘展开一张, offline 显示离线条。 */
@Composable
fun BusDemo(expanded: Boolean = false, offline: Boolean = false) {
    val c = Aioa.colors
    var open by remember { mutableStateOf(expanded) }
    var lens by remember { mutableStateOf("ALL") }
    val glass = rememberGlassState()
    val keys = listOf(BusKey("PEOPLE", "参与者", "users", {}), BusKey("RESOURCES", "资源", "server", {}), BusKey("ME", "我", "user", {}))
    Box(Modifier.size(390.dp, 844.dp).background(c.background)) {
        Column(Modifier.fillMaxSize().glassBackdrop(glass)) {
            BusTopBar("总线", if (offline) "离线" else "在线", !offline, onSearch = {})
            if (offline) OfflineStrip("离线 · 已缓存到 22:41", {})
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 14.dp)) {
                BUS_ROWS.forEachIndexed { i, r -> BusRow(r, i) }
                Spacer(Modifier.height(BusSize.reserve + BusSize.tray))
            }
        }
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth()) {
            LensBar(listOf(BusLens("ALL", "全部"), BusLens("TALK", "对话"), BusLens("RUNNING", "运行中", 2), BusLens("SOURCE", "来源")), lens, { lens = it }, {})
            BusDesk(keys, backdrop = glass, tray = {
                if (open) {
                    TrayHead(3, "1 / 3", {}, { open = false }, "仅本机", lit = false)
                    Box(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) { TaskCard(APPROVAL, onOption = {}) }
                } else TrayStrip(3, "bot", "DSH 请求执行", "高风险", { open = true })
            })
        }
    }
}

@Composable
private fun BusRow(r: Row1, i: Int) {
    val c = Aioa.colors
    val pal = hxPalette()
    val tone = listOf(pal.chart1, pal.chart2, pal.chart3, pal.chart4, pal.chart5)[i % 5]
    Row(Modifier.fillMaxWidth().height(72.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Initial(r.name.take(1), 44, tone)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(r.name, c.text, 15, Modifier.weight(1f), weight = FontWeight.SemiBold)
                Text(r.time, c.textSecondary, 12)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(r.line, c.textSecondary, 13, Modifier.weight(1f))
                if (r.unread > 0) CountChip(r.unread)
            }
        }
    }
}

/** 画廊页: 收起, 展开一张, 离线三态并排。 */
@Composable
fun BusGallery() {
    Column(verticalArrangement = Arrangement.spacedBy(24.dp)) {
        BusDemo()
        BusDemo(expanded = true)
        BusDemo(offline = true)
    }
}
