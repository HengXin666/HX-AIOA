package com.hengxin.aioa.ui.todo

import com.hengxin.hxui.ListGroup
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.TodoFold
import com.hengxin.aioa.kit.TodoLine
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.hxui.TreePath
import com.hengxin.aioa.ui.SpacesState
import com.hengxin.aioa.ui.pview.PluginViews

private const val CARD_MAX_W = 300

/**
 * 主人那条消息下面挂它生出来的待办 (待办的 src 指向这条消息): 与看板同一种行, 点开是待办详情 (插件界面, #1310)。
 * 整理员的回复里不写 id (#122), 想看哪条直接点这里。
 */
@Composable
fun TodoChips(spaces: SpacesState, views: PluginViews, channel: String, seq: Long, mine: Boolean, onJump: (Long) -> Unit) {
    val rows = spaces.todos(channel) ?: return
    val mineRows = remember(rows, seq) { rows.filter { it.src == seq } }
    if (mineRows.isEmpty()) return
    val ui = rememberTodoUi(spaces, views, rows) { _, s -> onJump(s) }
    val c = Aioa.colors
    val now = rememberNow()
    var closed by remember { mutableStateOf(setOf<String>()) }
    val shown = remember(rows, seq) { hits(forest(rows), seq, false) }
    // 与看板同一种行 (#121): 一行一条, 子项带层级连线, 父项带进度
    Box(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        ListGroup(Modifier.widthIn(max = CARD_MAX_W.dp)) {
            val fold = { id: String -> closed = if (id in closed) closed - id else closed + id }
            shown.forEach { n -> Lines(n, emptyList(), now, closed, fold, ui.open) { r -> spaces.setTodo(channel, r, !r.finished) } }
            Spacer(Modifier.height(2.dp))
        }
    }
    ui.Sheets()
}

// 这条消息生出来的待办: 父项也来自这条消息时只画父项 (子项在它下面)
private fun hits(nodes: List<TodoNode>, seq: Long, under: Boolean): List<TodoNode> = nodes.flatMap { n ->
    val hit = n.row.src == seq
    (if (hit && !under) listOf(n) else emptyList()) + hits(n.kids, seq, hit || under)
}

@Composable
private fun Lines(n: TodoNode, lasts: TreePath, now: Long, closed: Set<String>, toggle: (String) -> Unit, open: (TodoRow) -> Unit, tick: (TodoRow) -> Unit) {
    val r = n.row
    val shut = r.id in closed
    val fold = if (n.kids.isNotEmpty()) TodoFold(n.done, n.total, shut) { toggle(r.id) } else null
    TodoLine(r, now, { open(r) }, { tick(r) }, lasts = lasts, fold = fold)
    if (!shut) n.kids.forEachIndexed { i, k -> Lines(k, lasts + (i == n.kids.lastIndex), now, closed, toggle, open, tick) }
}
