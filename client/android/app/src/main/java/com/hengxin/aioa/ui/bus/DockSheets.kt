package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickGrid
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TopBarRound
import com.hengxin.aioa.kit.WorkspaceRow
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.domainRows
import com.hengxin.aioa.ui.rememberAnswer

// 弹层最高占屏高 80%, 内容多了在里面滚
private const val SHEET_FRACTION = 0.8f
private val SHEET_PAD = 20.dp
private const val META_SP = 12
private const val MEMO_SEND = "记到备忘"

@Composable
private fun SheetBody(content: @Composable ColumnScope.() -> Unit) {
    val maxH = LocalConfiguration.current.screenHeightDp.dp * SHEET_FRACTION
    Column(Modifier.fillMaxWidth().heightIn(max = maxH).verticalScroll(rememberScrollState()).padding(bottom = 16.dp), content = content)
}

/**
 * ⊕ 快速开始 (#255 §5.4): 大输入框记到备忘 (给 Agent 的指令先落在自己的备忘里), 下面是动作格。
 * 动作格收口了原镜头条菜单与站键, 参与者 / 资源 / Agent 任务都从这里进。
 */
@Composable
fun QuickStartSheet(chat: ChatModel, workspace: String?, onSent: () -> Unit, onPick: (Quick) -> Unit) {
    val c = Aioa.colors
    var text by rememberSaveable { mutableStateOf("") }
    val send = {
        val g = chat.groups
        g.openGroup(MessageDb.MEMO_GROUP)
        if (g.send(text)) { text = ""; onSent() }
    }
    SheetBody {
        SheetHeader(QUICK_TITLE) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon("folder", c.textSecondary, 14.dp)
                Text(workspace ?: BUS_TITLE, c.textSecondary, META_SP)
            }
        }
        Field(text, { text = it }, Modifier.fillMaxWidth().padding(horizontal = SHEET_PAD), placeholder = "想让 Agent 做什么? 先记到备忘", singleLine = false, minLines = 3, maxLines = 6)
        Row(Modifier.fillMaxWidth().padding(start = SHEET_PAD, end = SHEET_PAD, top = 8.dp), horizontalArrangement = Arrangement.End) {
            HxButton(MEMO_SEND, send, size = HxButtonSize.Sm, icon = "arrow-up", enabled = text.isNotBlank())
        }
        SheetLabel("或者", Modifier.padding(top = 8.dp))
        QuickGrid(Quick.entries.map { QuickAction(it.name, it.icon, it.label) }, { a -> onPick(Quick.valueOf(a.id)) })
    }
}

/** ⇄ 切换工作区 (#255 §5.2 的第一步): "全部会话" + 每个域; 当前的主色淡底 + ✓, 右上 + 新建域。 */
@Composable
fun SwitchSheet(chat: ChatModel, workspace: String?, onPick: (String?) -> Unit, onNew: () -> Unit) {
    val g = chat.groups
    val rows = g.rows()
    SheetBody {
        SheetHeader(SWITCH_TITLE) { TopBarRound("plus", false, onNew) }
        WorkspaceRow(BUS_TITLE, "${rows.size} 个会话", workspace == null, { onPick(null) }, icon = "inbox")
        g.folders.forEach { f ->
            val n = domainRows(rows, f).size
            WorkspaceRow(f.name, "$n 个会话", workspace == f.name, { onPick(f.name) })
        }
        if (g.folders.isEmpty()) KitQuiet("长按会话可以移进一个域, 每个域就是一个工作区", Modifier.padding(horizontal = SHEET_PAD, vertical = 12.dp))
    }
}

/** 🔔 需要我知道的事: 需要我的卡 (审批, @我, 事件) 一张张排开, 底下是系统会话; 右上 "全部逐条" 进逐条页。 */
@Composable
fun BellSheet(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, open: (BusPage) -> Unit) {
    val c = Aioa.colors
    val answer = rememberAnswer(chat)
    SheetBody {
        SheetHeader(BELL_TITLE) {
            if (needs.isNotEmpty()) Text("全部逐条 ›", c.accent, 13, Modifier.pointerTap { open(BusPage(BusPage.Kind.TRAY)) }.padding(vertical = 8.dp))
        }
        if (needs.isEmpty()) BusEmpty("0", "都处理了")
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            needs.forEach { n -> NeedCard(chat, n, answer) {} }
        }
        if (needs.isNotEmpty()) Text(TRAY_LOCAL_NOTE, c.textSecondary, META_SP, Modifier.padding(horizontal = SHEET_PAD, vertical = 8.dp))
        if (system.isNotEmpty()) Box(Modifier.padding(top = 8.dp)) { SystemRow(system) { open(BusPage(BusPage.Kind.SYSTEM)) } }
    }
}
