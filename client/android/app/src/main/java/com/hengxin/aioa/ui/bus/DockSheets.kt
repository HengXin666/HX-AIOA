package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickMenu
import com.hengxin.hxui.SheetHeader
import com.hengxin.hxui.liuliCascade
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.rememberAnswer

// 弹层最高占屏高 80%, 内容多了在里面滚
private const val SHEET_FRACTION = 0.8f
private const val TAB_COLLAB = "collab"
private const val TAB_DATA = "data"

@Composable
internal fun SheetBody(content: @Composable ColumnScope.() -> Unit) {
    val maxH = LocalConfiguration.current.screenHeightDp.dp * SHEET_FRACTION
    Column(Modifier.fillMaxWidth().heightIn(max = maxH).verticalScroll(rememberScrollState()).padding(bottom = 16.dp), content = content)
}

/** ⊕ 新建 (#256): 标题 "新建", 琉璃菜单项逐项弹出; 项由 quickItems 按服务端下发给。 */
@Composable
internal fun NewSheet(items: List<Quick>, onPick: (Quick) -> Unit) {
    SheetBody {
        SheetHeader(NEW_TITLE)
        QuickMenu(items.map { QuickAction(it.name, it.icon, it.label) }, { a -> onPick(Quick.valueOf(a.id)) })
    }
}

/**
 * 🔔 铃铛两道 (#270), 新稿 v5 (#2559): 实底升起弹层 NeedSheet (KitOverlay Rise, 静皮, 顶边在状态栏下 44), 头 "需要你" + 右侧小分段 协作 n | 数据 n。
 * 协作: 一件一张决策卡 (NeedDecision), 底下是系统会话与 "全部逐条"; 数据 (#574): 总览, 未处理告警在上, 再是设备, GitHub, CF, 插件卡片; sources 为假时 (在项目里) 只列本项目的告警。
 */
@Composable
fun BellSheet(chat: ChatModel, needs: List<Need>, data: List<BellData>, sources: Boolean, system: List<SystemItem>, close: () -> Unit, open: (BusPage) -> Unit) {
    val answer = rememberAnswer(chat)
    var tab by rememberSaveable { mutableStateOf(TAB_COLLAB) }
    val badge = bellDataBadge(data)
    val tabs = listOf(if (needs.isEmpty()) "协作" else "协作 ${needs.size}", if (badge > 0) "数据 $badge" else "数据")
    NeedSheet(close, tabs, if (tab == TAB_DATA) 1 else 0, { tab = if (it == 1) TAB_DATA else TAB_COLLAB }) {
        if (tab == TAB_DATA) DataLane(chat, data, sources, open) else CollabLane(chat, needs, system, answer, open)
    }
}

@Composable
private fun CollabLane(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, answer: (TaskSnapshot, TaskOption) -> Unit, open: (BusPage) -> Unit) {
    NeedLane(needs.size, { open(BusPage(BusPage.Kind.TRAY)) }) { i -> NeedDecision(chat, needs[i], answer) {} }
    if (system.isNotEmpty()) Box(Modifier.padding(top = 8.dp).liuliCascade(needs.size)) { SystemRow(system) { open(BusPage(BusPage.Kind.SYSTEM)) } }
}
