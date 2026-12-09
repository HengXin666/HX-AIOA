package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.KitQuiet
import androidx.compose.foundation.layout.Arrangement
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
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickMenu
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.liuliCascade
import com.hengxin.aioa.proto.Fetched
import com.hengxin.aioa.proto.StripInput
import com.hengxin.aioa.proto.StripMount
import com.hengxin.aioa.proto.StripPage
import com.hengxin.aioa.proto.StripSpace
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.proto.assemble
import com.hengxin.aioa.proto.dataGroups
import com.hengxin.aioa.proto.stripBadge
import com.hengxin.aioa.proto.stripRows
import com.hengxin.aioa.ui.pview.SLOT_APP_PAGE
import com.hengxin.aioa.ui.pview.rememberMounts
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.rememberAnswer

// 弹层最高占屏高 80%, 内容多了在里面滚
private const val SHEET_FRACTION = 0.8f
private val SHEET_PAD = 20.dp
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
 * 🔔 铃铛两道 (#270), 顶部 KitTabs 协作 | 数据。协作: 需要我的卡 (审批, @我, 成员的事件) 一张张排开, 底下是系统会话, 右上 "全部逐条";
 * 数据 (#431): 每个数据来源一行的小看板, 再是未处理事件; sources 为真时 (不属于任何项目) 列出全部来源, 否则只按本项目的事件成行。
 */
@Composable
fun BellSheet(chat: ChatModel, needs: List<Need>, data: List<BellData>, sources: Boolean, system: List<SystemItem>, open: (BusPage) -> Unit) {
    val answer = rememberAnswer(chat)
    var tab by rememberSaveable { mutableStateOf(TAB_COLLAB) }
    val src by rememberStripSources(sources && tab == TAB_DATA, chat.spaces.spaces)
    val mounts = rememberMounts(SLOT_APP_PAGE)
    val groups = dataGroups(data)
    val rows = if (!sources) assemble(emptyList(), data) else stripRows(
        StripInput(
            chat.metrics.hosts.map { it.strip() }, src.metrics, src.cf, src.github,
            chat.spaces.spaces.filter { !it.layout.hidden }.map { StripSpace(it, src.spaces[it.id] ?: Fetched.busy()) },
            src.pages ?: mounts.map { StripPage(StripMount(it.id, it.plugin, it.view, it.title, it.icon), Fetched.busy()) },
            data,
        ),
    )
    val tabs = listOf(KitTab(TAB_COLLAB, "协作", needs.size.takeIf { it > 0 }?.toString()), KitTab(TAB_DATA, "数据", stripBadge(rows).takeIf { it > 0 }?.toString()))
    SheetBody {
        SheetHeader(BELL_TITLE) {
            if (tab == TAB_COLLAB && needs.isNotEmpty()) HxButton("全部逐条", { open(BusPage(BusPage.Kind.TRAY)) }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
        }
        KitTabs(tabs, tab, { tab = it }, Modifier.padding(horizontal = 12.dp)) { cur ->
            if (cur == TAB_DATA) DataLane(chat, rows, groups, open) else CollabLane(chat, needs, system, answer, open)
        }
    }
}

@Composable
private fun CollabLane(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, answer: (TaskSnapshot, TaskOption) -> Unit, open: (BusPage) -> Unit) {
    if (needs.isEmpty()) KitQuiet("都处理了, 没有等你的事", Modifier.padding(16.dp), icon = "circle-check", tone = KitTone.Success)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        needs.forEachIndexed { i, n -> Box(Modifier.liuliCascade(i)) { NeedCard(chat, n, answer) {} } }
    }
    if (needs.isNotEmpty()) SheetLabel(TRAY_LOCAL_NOTE, Modifier.padding(top = 4.dp))
    if (system.isNotEmpty()) Box(Modifier.padding(top = 8.dp).liuliCascade(needs.size)) { SystemRow(system) { open(BusPage(BusPage.Kind.SYSTEM)) } }
}
