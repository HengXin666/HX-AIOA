package com.hengxin.aioa.ui.todo

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.todoCountdown
import com.hengxin.aioa.proto.TodoFlowStatus
import com.hengxin.aioa.proto.TodoNextBoard

// 「接下来」(#1100, 同 Web 待办默认视图): 只画现在能做的, 卡住的与挂起的各折成一行, 已完成不画只留入口
const val POINT_TODO_NEXT_ROW = "ui.todo.next.row"
const val POINT_TODO_NEXT_FOLD = "ui.todo.next.fold"
const val FOLD_BLOCKED = "blocked"
const val FOLD_HOLD = "hold"
private const val TICK_ICON = "square"
private const val SEP = " · "
// 次行里前置的标题只留个头, 让派活方与 issue 也露得出来
private const val WAIT_TITLE_MAX = 12

/** 行上的动作: 点开详情, 勾完成, 去看已完成。 */
class TodoNextActs(val open: (TodoRow) -> Unit, val tick: (TodoRow) -> Unit, val showDone: () -> Unit)

/** 谁派的, 谁在做: "小澪 派给 Codex" / "小澪 派" / "Codex 在做"。 */
fun todoPeople(r: TodoRow): String? = when {
    r.lead != null && r.who != null && r.who != r.lead -> "${r.lead} 派给 ${r.who}"
    r.lead != null -> "${r.lead} 派"
    r.who != null -> "${r.who} 在做"
    else -> null
}

/** 次行: 等谁 (最多写 1 个标题 + 总数), 解锁几条 (标签位让给了 "进行中" 时), 派活方 / 在做的人, issue 状态。 */
fun todoNextSub(r: TodoRow, waits: List<String>, unlocks: Int = 0): String = listOfNotNull(
    waits.firstOrNull()?.let { t -> "等「${if (t.length > WAIT_TITLE_MAX) t.take(WAIT_TITLE_MAX) + "…" else t}」" + if (waits.size > 1) " 等 ${waits.size} 条" else "" },
    "解锁 $unlocks 条".takeIf { unlocks > 0 },
    todoPeople(r),
    r.issue?.let { n -> "#$n " + if (r.ghOpen == false) "已关闭" else "打开" },
).joinToString(SEP)

/** 列表里的「接下来」: 现在能做的一行一个 (虚拟列表), 下面 "N 条在等前置" / "N 条挂起" 可展开, 最后是已完成的入口。 */
fun LazyListScope.todoNextItems(board: TodoNextBoard, now: Long, unfold: Set<String>, toggle: (String) -> Unit, acts: TodoNextActs) {
    if (board.next.isEmpty()) item(key = "next:quiet") {
        val text = if (board.blocked.isEmpty()) "现在没有要做的待办。点右下角新建, 或在群里丢个想法" else "现在能做的都做完了, 剩下的在等前置"
        KitQuiet(text, Modifier.padding(vertical = 16.dp), icon = "list-checks")
    } else {
        item(key = "next:title") { SectionTitle("现在能做", board.next.size) }
        items(board.next, key = { "next:${TodoNextBoard.keyOf(it)}" }) { r -> TodoNextRow(r, board, now, acts) }
    }
    for ((fold, rows) in listOf(FOLD_BLOCKED to board.blocked, FOLD_HOLD to board.hold)) {
        if (rows.isEmpty()) continue
        val open = fold in unfold
        item(key = "fold:$fold") { TodoNextFold(fold, rows.size, open) { toggle(fold) } }
        if (open) items(rows, key = { "$fold:${TodoNextBoard.keyOf(it)}" }) { r -> TodoNextRow(r, board, now, acts, indent = 1) }
    }
    if (board.done > 0) item(key = "next:done") {
        KitRow("已完成 ${board.done} 条", "在看板里看, 可撤销或清除", lead = { GlassGlyph("check-check") }, end = { MetaChevron() }, onClick = acts.showDone)
    }
}

/** 折叠行: "3 条在等前置" (链) / "2 条挂起" (暂停), 点了就地展开。 */
@Composable
fun TodoNextFold(fold: String, count: Int, open: Boolean, onClick: () -> Unit) = Point(POINT_TODO_NEXT_FOLD) {
    val blocked = fold == FOLD_BLOCKED
    KitRow(
        if (blocked) "$count 条在等前置" else "$count 条挂起",
        if (blocked) "前置做完就会出现在上面" else "挂起的不排进接下来",
        lead = { GlassGlyph(if (blocked) "link" else "circle-pause", Aioa.colors.textSecondary) },
        open = open, onClick = onClick,
    )
}

/** 一条待办: 勾选块, 标题, 次行 (等谁, 派活方 / 在做的人, issue), 右侧截止倒计时, 一个标签 (进行中, 否则解锁几条), 标题留得出宽度。 */
@Composable
fun TodoNextRow(r: TodoRow, board: TodoNextBoard, now: Long, acts: TodoNextActs, indent: Int = 0) = Point(POINT_TODO_NEXT_ROW) {
    val c = Aioa.colors
    val flow = board.flowOf(r)
    val unlocks = flow?.unlocks?.size ?: 0
    val due = r.due?.let { todoCountdown(it, now) }
    val doing = r.state == TodoRow.STATE_DOING
    val tags = listOfNotNull(if (doing) KitTag("进行中", KitTone.Primary, live = true) else KitTag("解锁 $unlocks", KitTone.Success).takeIf { unlocks > 0 })
    KitRow(
        r.title, todoNextSub(r, board.waitingTitles(r), if (doing) unlocks else 0),
        status = due?.first?.removePrefix("还剩 ").orEmpty(), statusColor = if (due?.second == true) c.danger else null,
        tags = tags, indent = indent, dim = flow?.status == TodoFlowStatus.HOLD,
        lead = { Box(Modifier.pointerTap { acts.tick(r) }) { GlassGlyph(TICK_ICON, c.textSecondary) } },
        onClick = { acts.open(r) },
    )
}

/**
 * 编辑里选前置 (#1100): 同群没结束的待办一行一个, 选中的右边打勾; 会成环的 (以它为前置的后续) 不列。
 * pool 已按同群过滤, picked 是当前选的 id。
 */
@Composable
fun TodoAfterPick(pool: List<TodoRow>, picked: List<String>, onToggle: (TodoRow) -> Unit) {
    if (pool.isEmpty()) return KitQuiet("同群里没有别的没完成的待办可选", icon = "list-checks")
    Column {
        pool.forEach { r ->
            val on = r.id in picked
            KitRow(
                r.title, listOfNotNull(todoPeople(r), r.issue?.let { "#$it" }).joinToString(SEP),
                selected = on, end = { if (on) com.hengxin.aioa.kit.Icon("check", Aioa.colors.accent, 16.dp) },
                onClick = { onToggle(r) },
            )
        }
    }
}
