package com.hengxin.aioa.ui.todo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.ui.SpacesState
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.aioa.ui.pview.ViewGo

const val POINT_TODO_FLOW_OPEN = "ui.todo.flow.open"

/**
 * 切点 ui.todo.flow.open 的安卓 core: 实现 (#1160, 同 Web todo/TodoBoardHost.tsx): 依赖流里点一行; 入参: 行 id (群:待办 id), 本账号的待办;
 * 认出的待办交给 [open] (打开现有详情, 改优先级, 分区, 截止都在里面) 并返回 true, 认不出返回 false 交回插件的 open 动作。插件可改成打开别的详情。
 */
fun todoFlowOpen(id: String, byKey: Map<String, TodoRow>, open: (TodoRow) -> Unit): Boolean {
    val t = byKey[id] ?: return false
    open(t)
    return true
}

/** 看板与动作回的详情地址共用: 点一条出详情 (待办插件的插件界面, #1310), 编辑, 删除, 跳原消息都在里面。 */
class TodoUi(
    private val spaces: SpacesState,
    private val views: PluginViews,
    private val rows: List<TodoRow>,
    private val onJump: (String, Long) -> Unit,
    atState: MutableState<TodoAt?>,
) {
    private var at by atState
    val open: (TodoRow) -> Unit = { at = TodoAt(it.channel, it.id) }

    fun create(area: String?, channel: String? = null) {
        at = TodoAt(channel ?: homeGroup(rows), newTodoId(), fresh = true, area = area)
    }

    @Composable
    fun Sheets() {
        val a = at ?: return
        val row = rows.find { it.channel == a.channel && it.id == a.id }
        // 这条在本地没了 (删了) 就关掉; 新建的还没同步回来时照常开着
        if (row == null && !a.fresh) {
            LaunchedEffect(a) { at = null }
            return
        }
        val byKey = remember(rows) { rows.associateBy { "${it.channel}:${it.id}" } }
        TodoItemSheet(views, a, row, byKey, open, { at = null }, onJump)
    }
}

// 打开的详情放在组合里, 行变了 (同步回来) 用最新的那份找
@Composable
internal fun rememberTodoUi(spaces: SpacesState, views: PluginViews, rows: List<TodoRow>, onJump: (String, Long) -> Unit): TodoUi {
    val at = remember { mutableStateOf<TodoAt?>(null) }
    return TodoUi(spaces, views, rows, onJump, at)
}

/**
 * 插件界面动作回的待办详情地址 (精简列表, 重点卡, 消息下挂的待办, 接下来点行或新建, #1311) 就地开详情抽屉, 同看板点行 (切点 ui.todo.flow.open);
 * 别的地址照常跳转 ([ViewGo])。外壳挂一个; 全部待办拉到之前先不开, 免得把还没到的那条当成删了。
 */
@Composable
fun TodoSheetHost(spaces: SpacesState, views: PluginViews, onJump: (String, Long) -> Unit) {
    val at = remember { mutableStateOf<TodoAt?>(null) }
    DisposableEffect(Unit) {
        val off = ViewGo.on { url -> todoAtOf(url)?.also { at.value = it } != null }
        onDispose { off() }
    }
    if (at.value == null) return
    val rows = spaces.allTodos() ?: return
    TodoUi(spaces, views, rows, onJump, at).Sheets()
}
