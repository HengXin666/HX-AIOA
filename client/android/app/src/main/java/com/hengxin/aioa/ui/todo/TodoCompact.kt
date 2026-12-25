package com.hengxin.aioa.ui.todo

import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.Chip
import androidx.compose.foundation.shape.CircleShape
import com.hengxin.hxui.page
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Card
import com.hengxin.hxui.CardHeader
import com.hengxin.hxui.Icon
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.kit.LocalFlowOpen
import com.hengxin.aioa.ui.SpacesState
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.hxui.Text as KitText

private const val FOCUS_LIMIT = 5
private const val ALL = "全部"

/**
 * 总览里 "点子待办" 工作台的待办组件: 与看板同一份数据 (本账号全部群) 和同一套行, 按分区切换, 截止近的在前;
 * "打开看板" 进全屏看板 (分区 / 截止 / 日期 / 仓库, 可新建)。
 */
@Composable
fun TodoCompact(spaces: SpacesState, views: PluginViews, limit: Int, onJump: (String, Long) -> Unit) {
    val c = Aioa.colors
    val rows = spaces.allTodos() ?: return KitLoading(rows = 2)
    var area by rememberSaveable { mutableStateOf(ALL) }
    var closed by rememberSaveable { mutableStateOf(setOf<String>()) }
    var board by rememberSaveable { mutableStateOf(false) }
    val ui = rememberTodoUi(spaces, rows, onJump)
    val areas = remember(rows) { rows.filter { !it.finished }.map { it.areaKey }.distinct() }
    val open = remember(rows, area) { forest(rows.filter { !it.finished && (area == ALL || it.areaKey == area) }, rows) }
    val toggle = { k: String -> closed = if (k in closed) closed - k else closed + k }
    CompositionLocalProvider(LocalNow provides rememberNow()) { Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            SmallChip("maximize-2", "打开看板", true) { board = true }
            SmallChip("plus", "新建", false) { ui.create(area.takeIf { it != ALL && it != TodoRow.AREA_NONE }) }
            (listOf(ALL) + areas).forEach { a -> SmallChip(null, a, a == area) { area = a } }
        }
        if (open.isEmpty()) com.hengxin.hxui.KitQuiet("没有待办, 点新建或去群里丢个想法", icon = "list-checks")
        open.take(limit).forEach { NodeRows(it, 0, closed, toggle, ui.open, showRepo = true, showArea = area == ALL, tick = ui.tick) }
        if (open.size > limit) KitText("还有 ${open.size - limit} 条, 打开看板看全部", c.textSecondary, 12, Modifier.padding(start = 12.dp, top = 6.dp).kitClickable { board = true })
        if (!board) UndoBar(spaces, Modifier.padding(top = 8.dp))
    } }
    ui.Sheets()
    if (board) TodoBoardScreen(spaces, views, { board = false }, onJump)
}

const val POINT_TODO_FLOW_OPEN = "ui.todo.flow.open"

/**
 * 切点 ui.todo.flow.open 的安卓 core: 实现 (#1160, 同 Web todo/TodoFlowHost.tsx): 依赖流里点一行; 入参: 行 id (群:待办 id), 本账号的待办;
 * 认出的待办交给 [open] (打开现有详情, 改优先级, 分区, 截止都在里面) 并返回 true, 认不出返回 false 交回插件的 open 动作。插件可改成打开别的详情。
 */
fun todoFlowOpen(id: String, byKey: Map<String, TodoRow>, open: (TodoRow) -> Unit): Boolean {
    val t = byKey[id] ?: return false
    open(t)
    return true
}

/**
 * 点子待办插件页 (#1160, 照 NextTodo 手机 "接下来"): 一屏只留依赖流这一套列表; 宿主补上 "新建" (完整编辑) 与 "看板" (全屏看板),
 * 点行打开现有的待办详情。已完成照旧由主人自己在看板里勾掉清除。
 */
@Composable
fun TodoFlowHost(spaces: SpacesState, views: PluginViews, onJump: (String, Long) -> Unit, content: @Composable () -> Unit) {
    val rows = spaces.allTodos().orEmpty()
    var board by rememberSaveable { mutableStateOf(false) }
    val ui = rememberTodoUi(spaces, rows, onJump)
    val byKey = remember(rows) { rows.associateBy { "${it.channel}:${it.id}" } }
    CompositionLocalProvider(LocalFlowOpen provides { id: String -> todoFlowOpen(id, byKey, ui.open) }) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            com.hengxin.aioa.kit.FlowPageHead("接下来") {
                SmallChip("plus", "新建", false) { ui.create(null) }
                SmallChip("maximize-2", "看板", false) { board = true }
            }
            content()
        }
    }
    ui.Sheets()
    if (board) TodoBoardScreen(spaces, views, { board = false }, onJump)
}

/** 总览 "日常" 页的重点待办: 星标, P1, 24 小时内到期与已逾期; 没有就不占位置。 */
@Composable
fun TodoFocus(spaces: SpacesState, views: PluginViews, onJump: (String, Long) -> Unit) {
    val rows = spaces.allTodos() ?: return
    val now = rememberNow()
    val focus = remember(rows, now) { focusNodes(rows, now) }
    var board by rememberSaveable { mutableStateOf(false) }
    val ui = rememberTodoUi(spaces, rows, onJump)
    if (focus.isNotEmpty()) CompositionLocalProvider(LocalNow provides now) { Card(onClick = { board = true }) {
        CardHeader("list-checks", "重点待办", "${focus.size} 条")
        focus.take(FOCUS_LIMIT).forEach { NodeRows(it, 0, emptySet(), {}, ui.open, showRepo = true, showArea = true, tick = ui.tick) }
        if (focus.size > FOCUS_LIMIT) KitText("还有 ${focus.size - FOCUS_LIMIT} 条, 点开看板", Aioa.colors.textSecondary, 12, Modifier.padding(start = 12.dp, top = 4.dp))
        if (!board) UndoBar(spaces, Modifier.padding(top = 8.dp))
    } }
    ui.Sheets()
    if (board) TodoBoardScreen(spaces, views, { board = false }, onJump)
}

/** 全屏看板: 本账号全部群的待办 (待办插件的看板, #1309), 返回键关闭。 */
@Composable
fun TodoBoardScreen(spaces: SpacesState, views: PluginViews, close: () -> Unit, onJump: (String, Long) -> Unit) {
    val c = Aioa.colors
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Column(Modifier.fillMaxSize().background(c.page).statusBarsPadding()) {
            // 页头与其它子页同一套 (PageBar: 48 返回, 17 半粗标题左对齐)
            com.hengxin.hxui.PageBar("全部待办", close)
            TodoBoardSlot(spaces, views, null, { ch, seq -> close(); onJump(ch, seq) }, Modifier.fillMaxSize())
        }
    }
}

/** 精简视图与重点卡片共用: 点一条出详情, 详情里可编辑, 删除, 跳原消息。 */
class TodoUi(
    private val spaces: SpacesState,
    private val rows: List<TodoRow>,
    private val onJump: (String, Long) -> Unit,
    pickedState: MutableState<TodoRow?>,
    editingState: MutableState<TodoRow?>,
) {
    private var picked by pickedState
    private var editing by editingState
    val open: (TodoRow) -> Unit = { picked = it }
    val tick: (TodoRow) -> Unit = { spaces.setTodo(it.channel, it, !it.finished) }

    fun create(area: String?, channel: String? = null) {
        editing = TodoRow(newTodoId(), "", null, TodoRow.STATE_OPEN, 2, null, 0, channel = channel ?: homeGroup(rows), area = area)
    }

    @Composable
    fun Sheets() {
        picked?.let { p -> rows.find { it.channel == p.channel && it.id == p.id } }?.let { r ->
            TodoSheet(
                r, rows, { picked = null },
                setState = { s -> spaces.setState(r.channel, r, s) },
                setPrio = { p -> spaces.setPrio(r.channel, r, p) },
                edit = { picked = null; editing = r },
                remove = { picked = null; spaces.deleteTodo(r) },
                undoRoll = { spaces.undoRoll(r) },
            ) { seq -> picked = null; onJump(r.channel, seq) }
        }
        editing?.let { r -> TodoEdit(r, areasOf(rows), pool = rows, fresh = rows.none { it.channel == r.channel && it.id == r.id }, close = { editing = null }) { spaces.saveTodo(it.first, it.second) } }
    }
}

// 打开的详情与编辑放在组合里, 行变了 (同步回来) 用最新的那份找, 详情跟着刷新
@Composable
internal fun rememberTodoUi(spaces: SpacesState, rows: List<TodoRow>, onJump: (String, Long) -> Unit): TodoUi {
    val picked = remember { mutableStateOf<TodoRow?>(null) }
    val editing = remember { mutableStateOf<TodoRow?>(null) }
    return TodoUi(spaces, rows, onJump, picked, editing)
}

@Composable
private fun SmallChip(icon: String?, label: String, on: Boolean, onClick: () -> Unit) = Chip(label, on, icon, onClick = onClick)
