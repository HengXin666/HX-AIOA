package com.hengxin.aioa.ui.todo

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.LocalFlowOpen
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.link.NavCodec
import com.hengxin.aioa.link.NavTarget
import com.hengxin.aioa.ui.pview.LocalViewLinks
import com.hengxin.aioa.ui.pview.PluginViewItem
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.aioa.ui.pview.SLOT_APP_PAGE
import com.hengxin.aioa.ui.pview.SLOT_CTX_PATH
import com.hengxin.aioa.ui.pview.slotQuery
import com.hengxin.hxui.Sheet

private val SHEET_PAD = 16.dp

/** 打开哪条待办: 同协议 TodoItemRef 与 todoItemPath (ctx.path = todo/<群>/<id>[?new=1&parent=&area=])。 */
data class TodoAt(val channel: String, val id: String, val fresh: Boolean = false, val parent: String? = null, val area: String? = null) {
    fun path(): String {
        val q = listOfNotNull(if (fresh) "new=1" else null, parent?.let { "parent=" + Uri.encode(it) }, area?.let { "area=" + Uri.encode(it) })
        return Constants.TODO_ITEM_PATH + Uri.encode(channel) + "/" + Uri.encode(id) + if (q.isEmpty()) "" else "?" + q.joinToString("&")
    }
}

/**
 * 待办详情与编辑 (#1310, 同 Web todo/TodoItemSheet.tsx): 内容是待办插件出的插件界面 (借看板的 app.page 挂载), 宿主只给抽屉;
 * 点里面的待办行换成那一条 (切点 ui.todo.flow.open), 来源消息的站内链接关掉抽屉再跳; 设了提醒的补上手机权限与系统闹钟 (服务端做不了的本机事)。
 */
@Composable
fun TodoItemSheet(views: PluginViews, at: TodoAt, row: TodoRow?, byKey: Map<String, TodoRow>, open: (TodoRow) -> Unit, close: () -> Unit, jump: (String, Long) -> Unit) {
    val query = remember(at) { slotQuery(SLOT_APP_PAGE, mapOf(SLOT_CTX_PATH to at.path())) }
    val links = { url: String ->
        val t = NavCodec.parseHref(url) as? NavTarget.Chat
        val seq = t?.seq
        if (t != null && seq != null) {
            close()
            jump(t.channel, seq)
        }
        seq != null
    }
    Sheet(close) {
        Column(Modifier.imePadding().verticalScroll(rememberScrollState()).padding(horizontal = SHEET_PAD).padding(bottom = SHEET_PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CompositionLocalProvider(LocalFlowOpen provides { id: String -> todoFlowOpen(id, byKey, open) }, LocalViewLinks provides links) {
                PluginViewItem(views, Constants.TODO_PLUGIN, Constants.TODO_BOARD_VIEW, query)
            }
            row?.let { TodoDeviceBar(it) }
        }
    }
}
