package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.ActivityItem
import com.hengxin.aioa.kit.ActivityStrip
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CountChip
import com.hengxin.aioa.kit.GlassBox
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandDock
import com.hengxin.aioa.kit.IslandSpec
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickGrid
import com.hengxin.aioa.kit.SearchCapsule
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.SheetSurface
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.WorkspaceHeader
import com.hengxin.aioa.kit.WorkspaceRow

private val PHONE_W = 390.dp
private val PHONE_H = 760.dp

private val ROWS = listOf(
    Triple("开发群", "DSH: PR #255 帮忙看下", 3),
    Triple("运维", "nas 磁盘 92% · 快满了", 0),
    Triple("Claude", "PR #255 已开, 等你看", 1),
    Triple("家里", "[新公告] 周末回来吗", 0),
)

/** v9 工作区首页 (#256): 顶栏, 搜索胶囊, 活动条, 无分隔线的会话行, 三块分开的灵动岛; 点岛切换下面的弹层面。 */
@Composable
fun IslandGallery() {
    var open by remember { mutableStateOf<Island?>(null) }
    Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
        Box(Modifier.size(PHONE_W, PHONE_H).background(Aioa.colors.background)) {
            Column(Modifier.fillMaxSize()) {
                WorkspaceHeader("HX-AIOA", "今天 · 2 个 Agent 在干活", "恒", true, {}, {})
                Box(Modifier.padding(horizontal = PAGE_MARGIN)) { SearchCapsule("搜索会话, 文件, 指令", {}) }
                ActivityStrip(
                    listOf(ActivityItem("a", "bot", "Claude · 底栏 demo", "3/4", 0.75f), ActivityItem("b", "shield-check", "DSH 请求重启 nginx", "1 分钟前")),
                    {},
                    Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp),
                )
                ROWS.forEach { (t, p, n) ->
                    MetaRow(t, p, status = "12:41", pressTint = true, lead = { GlassBox { Text(t.take(1), Aioa.colors.text, 15) } }, end = { if (n > 0) CountChip(n) }, onClick = {})
                }
            }
            IslandDock(
                IslandSpec("circle-plus", "快速开始"), IslandSpec("arrow-left-right", "切换工作区"), IslandSpec("bell", "需要我知道的事", 4),
                open, { open = if (open == it) null else it }, Modifier.align(Alignment.BottomCenter),
            )
        }
        Box(Modifier.size(PHONE_W, PHONE_H).background(Aioa.colors.background), contentAlignment = Alignment.BottomCenter) {
            SheetSurface(Modifier.fillMaxWidth().padding(8.dp), strong = true) { IslandSheetDemo(open ?: Island.Start) }
        }
    }
}

@Composable
private fun IslandSheetDemo(island: Island) {
    when (island) {
        Island.Start -> {
            SheetHeader("快速开始")
            SheetLabel("或者")
            QuickGrid(
                listOf(QuickAction("g", "message-square-plus", "新建群"), QuickAction("j", "scan-line", "加入群"), QuickAction("f", "layers", "新建域"), QuickAction("p", "users", "参与者"), QuickAction("r", "server", "资源")),
                {},
            )
        }
        Island.Switch -> {
            SheetHeader("切换工作区")
            WorkspaceRow("总线", "24 个会话", false, {}, icon = "inbox")
            WorkspaceRow("HX-AIOA", "3 个会话", true, {})
            WorkspaceRow("家里", "2 个会话", false, {})
        }
        Island.Bell -> {
            SheetHeader("需要我")
            MetaRow("@我 · 开发群", "PR #255 帮忙看下", status = "12:41")
            MetaRow("告警 · nas", "磁盘 92%, 快满了", status = "12:28")
        }
    }
    Box(Modifier.padding(bottom = 16.dp))
}
