package com.hengxin.aioa.ui.bus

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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickMenu
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.liuliCascade
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.rememberAnswer

// 弹层最高占屏高 80%, 内容多了在里面滚
private const val SHEET_FRACTION = 0.8f
private val SHEET_PAD = 20.dp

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

/** 🔔 需要我知道的事: 需要我的卡 (审批, @我, 事件) 一张张排开 (级联入场), 底下是系统会话; 右上 "全部逐条" 进逐条页。 */
@Composable
fun BellSheet(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, open: (BusPage) -> Unit) {
    val answer = rememberAnswer(chat)
    SheetBody {
        SheetHeader(BELL_TITLE) {
            if (needs.isNotEmpty()) HxButton("全部逐条", { open(BusPage(BusPage.Kind.TRAY)) }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
        }
        if (needs.isEmpty()) BusEmpty("0", "都处理了")
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            needs.forEachIndexed { i, n -> Box(Modifier.liuliCascade(i)) { NeedCard(chat, n, answer) {} } }
        }
        if (needs.isNotEmpty()) SheetLabel(TRAY_LOCAL_NOTE, Modifier.padding(top = 4.dp))
        if (system.isNotEmpty()) Box(Modifier.padding(top = 8.dp).liuliCascade(needs.size)) { SystemRow(system) { open(BusPage(BusPage.Kind.SYSTEM)) } }
    }
}
