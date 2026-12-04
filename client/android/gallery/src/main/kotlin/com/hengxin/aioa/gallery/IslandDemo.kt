package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.ActivityItem
import com.hengxin.aioa.kit.HomeTopBar
import com.hengxin.aioa.kit.ActivityFold
import com.hengxin.aioa.kit.BrandAvatar
import com.hengxin.aioa.kit.AgentBrand
import com.hengxin.aioa.kit.ConvRow
import com.hengxin.aioa.kit.ConvLine
import com.hengxin.aioa.kit.ConvAvatar
import com.hengxin.aioa.kit.WsNode
import com.hengxin.aioa.kit.WsKind
import com.hengxin.aioa.kit.WsLeaf
import com.hengxin.aioa.kit.WsFilter
import com.hengxin.aioa.kit.WorkspaceTree
import com.hengxin.aioa.kit.CONTENT_LAYER
import com.hengxin.aioa.kit.Liuli
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.liuli
import com.hengxin.aioa.kit.liuliShadow
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandDock
import com.hengxin.aioa.kit.IslandSpec
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickMenu
import com.hengxin.aioa.kit.SearchCapsule
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetSurface

private val PHONE_W = 390.dp
private val PHONE_H = 760.dp

private val ROWS = listOf(
    Triple("开发群", "DSH: PR #255 帮忙看下", 3),
    Triple("运维", "nas 磁盘 92% · 快满了", 0),
    Triple("Claude", "PR #255 已开, 等你看", 1),
    Triple("家里", "[新公告] 周末回来吗", 0),
)

/** v9 工作区首页 (#256): 顶栏日期, 搜索框, 进行中折叠条, 圆形头像会话行, 三块分开的灵动岛; 点岛切换下面的弹层面。 */
@Composable
fun IslandGallery() {
    var open by remember { mutableStateOf<Island?>(null) }
    var fold by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
        // 同 BusRoot: 列表登记在手机壁纸的取样源上 (CONTENT_LAYER), 岛透过它看到壁纸 + 列表
        LiuliPhone(Modifier.size(PHONE_W, PHONE_H)) { g ->
            Column(Modifier.fillMaxSize().glassBackdrop(g, CONTENT_LAYER)) {
                HomeTopBar("今天", {}, null, "恒")
                Box(Modifier.padding(horizontal = PAGE_MARGIN)) { SearchCapsule("搜索会话, 文件, 指令", {}) }
                ActivityFold(
                    listOf(ActivityItem("a", "Claude · 底栏 demo", "3/4", 0.75f) { BrandAvatar(AgentBrand.CLAUDE, it) }, ActivityItem("b", "DSH 请求重启 nginx", "1 分钟前") { BrandAvatar(AgentBrand.DEEPSEEK, it) }),
                    fold, { fold = !fold },
                    Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp),
                )
                ROWS.forEach { (t, p, n) -> ConvRow(ConvLine(t, p, "12:41", n), { ConvAvatar(galleryMascot(t), t) }) }
            }
            IslandDock(
                IslandSpec("circle-plus", "新建"), IslandSpec("menu", "切换项目", text = "HX-AIOA"), IslandSpec("bell", "需要我知道的事", 4),
                open, { open = if (open == it) null else it }, Modifier.align(Alignment.BottomCenter), g,
            )
        }
        // 弹层不开窗口, 直接画面: 同 SheetSurface 的说明, 材质由调用方加 (浮层投影 + 琉璃)
        LiuliPhone(Modifier.size(PHONE_W, PHONE_H)) { g ->
            val shape = RoundedCornerShape(Liuli.radius)
            SheetSurface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).liuliShadow(shape, float = true).liuli(shape, backdrop = g)) { IslandSheetDemo(open ?: Island.Start) }
        }
    }
}

@Composable
private fun IslandSheetDemo(island: Island) {
    when (island) {
        Island.Start -> {
            SheetHeader("新建")
            QuickMenu(listOf(QuickAction("g", "message-square-plus", "新建群"), QuickAction("w", "layers", "新建项目")), {})
        }
        Island.Switch -> {
            SheetHeader("切换项目")
            val ws = listOf(
                WsNode("", WsKind.ALL, "总线", emptyList(), 24, false, false, false, 0),
                WsNode("d:HX-AIOA", WsKind.DOMAIN, "HX-AIOA", listOf(WsLeaf("dev", "开发群", "12:41"), WsLeaf("claude", "Claude", "12:30")), 2, true, true, true, 2),
                WsNode("d:家里", WsKind.DOMAIN, "家里", listOf(WsLeaf("home", "家里", "昨天")), 1, false, false, false, 1),
                WsNode("s:widgets:github", WsKind.SPACE, "GitHub", listOf(WsLeaf("graph", "贡献图", "", "git-branch")), 1, false, false, false, 0),
            )
            WorkspaceTree(ws, WsFilter.ALL, {}, setOf("d:HX-AIOA"), {}, {}, {}, { _, _ -> }) { c, size -> ConvAvatar(galleryMascot(c.title), c.title, size = size) }
        }
        Island.Bell -> {
            SheetHeader("需要我")
            ConvRow(ConvLine("开发群", "DSH: PR #255 帮忙看下", "12:41", 1), { ConvAvatar(galleryMascot("开发群"), "开发群") })
        }
    }
    Box(Modifier.padding(bottom = 16.dp))
}
