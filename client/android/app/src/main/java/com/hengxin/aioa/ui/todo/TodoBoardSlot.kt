package com.hengxin.aioa.ui.todo

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.LocalFlowOpen
import com.hengxin.aioa.ui.SpacesState
import com.hengxin.aioa.ui.pview.PluginViewItem
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.aioa.ui.pview.SLOT_APP_PAGE
import com.hengxin.aioa.ui.pview.SLOT_CTX_PATH
import com.hengxin.aioa.ui.pview.slotQuery
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.page
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.TabItem
import com.hengxin.hxui.Tabs

// 左右与页边距同为 16 (#230); 底部给新建按钮与撤销条留位
private const val PAD = 16
private const val FAB_ROOM = 88
private const val TAB_CHAT = "chat"
private const val TAB_TODO = "todo"
private val CHAT_TODO = listOf(TabItem(TAB_CHAT, "聊天", "message-circle"), TabItem(TAB_TODO, "待办", "list-checks"))

/**
 * 待办看板 (#1309, 同 Web todo/TodoBoardHost.tsx): 看板本身是待办插件出的插件界面 (看法, 筛选, 范围, 来源都在里面), 总览与群里经 app.page
 * (群里 ctx.path = chat/<群>), 待办空间经 space.panel; 宿主只补右下角新建 (完整编辑) 与撤销条, 点行或卡片打开现有的待办详情 (切点 ui.todo.flow.open)。
 */
@Composable
fun TodoBoardSlot(spaces: SpacesState, views: PluginViews, channel: String?, onJump: (String, Long) -> Unit, modifier: Modifier = Modifier, slot: String = SLOT_APP_PAGE) {
    val rows = spaces.allTodos().orEmpty()
    val ui = rememberTodoUi(spaces, views, rows, onJump)
    val byKey = remember(rows) { rows.associateBy { "${it.channel}:${it.id}" } }
    val ctx = if (slot == SLOT_APP_PAGE && channel != null) mapOf(SLOT_CTX_PATH to Constants.TODO_BOARD_CHAT + channel) else emptyMap()
    val query = remember(slot, channel) { slotQuery(slot, ctx) }
    Box(modifier.background(Aioa.colors.page)) {
        CompositionLocalProvider(LocalFlowOpen provides { id: String -> todoFlowOpen(id, byKey, ui.open) }) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = PAD.dp, vertical = 8.dp)) {
                PluginViewItem(views, Constants.TODO_PLUGIN, Constants.TODO_BOARD_VIEW, query)
                Spacer(Modifier.fillMaxWidth().height(FAB_ROOM.dp))
            }
        }
        UndoBar(spaces, Modifier.align(Alignment.BottomStart).padding(start = 14.dp, end = 84.dp, bottom = 22.dp))
        HxButton(onClick = { ui.create(null, channel) }, modifier = Modifier.align(Alignment.BottomEnd).padding(18.dp), size = HxButtonSize.IconLg, icon = "plus")
    }
    ui.Sheets()
}

/** 待办群顶上的 聊天 / 待办 切换。 */
@Composable
fun ChatTodoTabs(todo: Boolean, set: (Boolean) -> Unit) {
    Tabs(CHAT_TODO, if (todo) TAB_TODO else TAB_CHAT, { set(it == TAB_TODO) }, Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 6.dp))
}
