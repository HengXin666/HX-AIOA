package com.hengxin.aioa.ui.todo

import com.hengxin.aioa.kit.HxMotion
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.proto.TodoNextBoard
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import androidx.compose.foundation.shape.CircleShape
import com.hengxin.aioa.kit.slab
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.kit.page
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.ui.ALL_TODOS
import com.hengxin.aioa.ui.SpacesState
import com.hengxin.aioa.ui.openUrl
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 左右与页边距同为 16 (#230)
private const val PAD = 16
private val CARD = RoundedCornerShape(AioaShape.container)
private const val TAB_CHAT = "chat"
private const val TAB_TODO = "todo"
private val CHAT_TODO = listOf(TabItem(TAB_CHAT, "聊天", "message-circle"), TabItem(TAB_TODO, "待办", "list-checks"))
private val SWATCH = RoundedCornerShape(AioaShape.tag / 3)
private const val PROGRESS_TICKS = 40
// 主人勾了清除后先划线停一会儿再删 (#1062), 这段时间里再点一下就是反悔
private const val CLEAR_DELAY_MS = 1_200L

/**
 * 待办看板 (点子待办空间整页, 群里的 "待办" 页, 总览全屏看板同一个, #152): 接下来 (默认, #1100: 只画现在能做的, 卡住的折成一行, 已完成不画),
 * 派活方 (#1062), 看板 (按状态分列) 与 分区 / 截止 / 日期 / 仓库 四种列表,
 * 父子树可折叠, 父项显示全部子孙进度, 默认藏已完成 (派活方视图例外: 已完成的留着等主人勾选清除)。
 * channel 为 null 时看本账号全部群的待办; 群里可在 "本群 / 全部" 间切换。右下角新建 (生活事务不必经过群)。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TodoBoard(spaces: SpacesState, channel: String?, onJump: (String, Long) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val context = LocalContext.current
    val prefsKey = channel ?: ALL_TODOS
    val saved = remember(prefsKey) { TodoFilter.load(context, prefsKey) }
    var filter by remember(prefsKey) { mutableStateOf(saved.first) }
    var axis by remember(prefsKey) { mutableStateOf(saved.second) }
    var everywhere by rememberSaveable(prefsKey) { mutableStateOf(channel == null) }
    LaunchedEffect(filter, axis) { TodoFilter.save(context, prefsKey, filter, axis) }
    // 折叠的分组 / 父节点; 父节点默认展开
    var closed by rememberSaveable(prefsKey) { mutableStateOf(setOf<String>()) }
    // 接下来视图里展开了的 "在等前置" / "挂起"
    var unfold by rememberSaveable(prefsKey) { mutableStateOf(setOf<String>()) }
    var picked by remember { mutableStateOf<Pair<String, String>?>(null) }
    var editing by remember { mutableStateOf<TodoRow?>(null) }
    var sheet by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    val rows = if (everywhere || channel == null) spaces.allTodos() else spaces.todos(channel)
    val repos = remember(rows) { rows.orEmpty().map { it.repo ?: NO_REPO }.distinct().sortedWith(compareBy<String> { it == NO_REPO }.thenBy { it.lowercase() }) }
    val areas = remember(rows) { areasOf(rows.orEmpty()) }
    // 派活方视图不管 "已完成 隐藏": 干完的要留在板上等主人勾掉
    val shown = remember(rows, filter, axis) { rows.orEmpty().filter((if (axis == TodoAxis.LEAD) filter.copy(showDone = true) else filter)::keep) }
    val now = rememberNow()
    // 截止分桶 (今天 / 明天) 跟着时间走
    val all = rows.orEmpty()
    val secs = remember(shown, axis, now) { if (axis == TodoAxis.STATE) emptyList() else sections(shown, axis, all) }
    val cols = remember(shown, axis) { if (axis == TodoAxis.STATE) stateColumns(shown, all) else emptyList() }
    // 流转按全部待办算 (前置被筛掉也照样卡人), 画哪些再按筛选
    val next = remember(rows, filter, axis) { if (axis == TodoAxis.NEXT) TodoNextBoard.of(all, (filter.copy(showDone = true))::keep) else null }
    val toggle = { k: String -> closed = if (k in closed) closed - k else closed + k }
    // 勾了清除正在划线等删的 (uid); 时间到了还在里面就删, 期间再点一下取消
    var clearing by remember { mutableStateOf(setOf<String>()) }
    val scope = rememberCoroutineScope()
    val lead = LeadMarks(clearing, { r ->
        val k = r.uid()
        if (k in clearing) clearing = clearing - k
        else {
            clearing = clearing + k
            scope.launch {
                delay(CLEAR_DELAY_MS)
                if (k in clearing) {
                    clearing = clearing - k
                    spaces.deleteTodo(r)
                }
            }
        }
    }) { url -> openUrl(context, url) }
    Box(modifier.background(c.page)) {
        Column(Modifier.fillMaxSize()) {
            if (channel != null) ScopeSwitch(everywhere) { everywhere = it }
            AxisSwitch(axis) { axis = it }
            FilterBar(filter, axis != TodoAxis.NEXT, { sheet = true }, { filter = filter.copy(onlyStar = !filter.onlyStar) }) { filter = filter.copy(showDone = !filter.showDone) }
            rows?.takeIf { it.isNotEmpty() }?.let { Progress(it) }
            // 共享 (#204): 只在整页看板 (全部群) 出现
            if (channel == null) SharedStrip()
            PullToRefreshBox(refreshing, { refreshing = true; spaces.syncTodos(channel ?: rows?.firstOrNull()?.channel ?: DEFAULT_TODO_GROUP) { refreshing = false } }, Modifier.fillMaxSize()) {
                if (rows == null) return@PullToRefreshBox Empty("", loading = true)
                val pick = { r: TodoRow -> picked = r.channel to r.id }
                val tick = { r: TodoRow -> spaces.setTodo(r.channel, r, !r.finished) }
                if (next != null) return@PullToRefreshBox CompositionLocalProvider(LocalNow provides now) {
                    val acts = TodoNextActs(pick, tick) { axis = TodoAxis.STATE; filter = filter.copy(showDone = true) }
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 88.dp)) {
                        todoNextItems(next, now, unfold, { k -> unfold = if (k in unfold) unfold - k else unfold + k }, acts)
                    }
                }
                if (axis == TodoAxis.STATE && rows.isNotEmpty()) return@PullToRefreshBox CompositionLocalProvider(LocalNow provides now) {
                    TodoKanban(cols, closed, toggle, everywhere, pick, tick)
                }
                if (secs.isEmpty()) return@PullToRefreshBox Empty(if (rows.isEmpty()) "还没有待办, 点右下角新建, 或在群里丢个想法" else "筛选后没有待办")
                CompositionLocalProvider(LocalNow provides now) {
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = PAD.dp, end = PAD.dp, bottom = 88.dp)) {
                        for (s in secs) section(s, closed, toggle, everywhere, pick, tick, lead.takeIf { isLeadSection(s) })
                    }
                }
            }
        }
        UndoBar(spaces, Modifier.align(Alignment.BottomStart).padding(start = 14.dp, end = 84.dp, bottom = 22.dp))
        AddButton(Modifier.align(Alignment.BottomEnd).padding(18.dp)) {
            val group = channel?.takeIf { !everywhere } ?: homeGroup(rows.orEmpty())
            editing = TodoRow(newTodoId(), "", null, TodoRow.STATE_OPEN, 2, null, 0, channel = group, area = filter.areas.singleOrNull()?.takeIf { it != TodoRow.AREA_NONE })
        }
    }
    picked?.let { (ch, id) -> rows?.find { it.channel == ch && it.id == id } }?.let { r ->
        TodoSheet(
            r, rows.orEmpty(), { picked = null },
            setState = { s -> spaces.setState(r.channel, r, s) },
            setPrio = { p -> spaces.setPrio(r.channel, r, p) },
            edit = { picked = null; editing = r },
            remove = { picked = null; spaces.deleteTodo(r) },
            undoRoll = { spaces.undoRoll(r) },
        ) { seq -> picked = null; onJump(r.channel, seq) }
    }
    editing?.let { r -> TodoEdit(r, areas, pool = rows.orEmpty(), fresh = rows?.none { it.channel == r.channel && it.id == r.id } != false, close = { editing = null }) { spaces.saveTodo(it.first, it.second) } }
    if (sheet) FilterSheet(filter, repos, areas, { filter = it }) { sheet = false }
}

@Composable
private fun AddButton(modifier: Modifier, onClick: () -> Unit) {
    HxButton(onClick = onClick, modifier = modifier, size = HxButtonSize.IconLg, icon = "plus")
}

/** 群里的看板顶上: 本群 / 全部。 */
@Composable
private fun ScopeSwitch(all: Boolean, set: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = PAD.dp).padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        BarChip("message-circle", "本群", !all) { set(false) }
        BarChip("layers", "全部待办", all) { set(true) }
    }
}

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
private fun LazyListScope.section(s: TodoSection, closed: Set<String>, toggle: (String) -> Unit, showRepo: Boolean, open: (TodoRow) -> Unit, tick: (TodoRow) -> Unit, lead: LeadMarks? = null) {
    stickyHeader(key = "s:${s.key}") { SectionHeader(s) }
    for (g in s.groups) {
        item(key = "g:${g.key}") {
            val c = Aioa.colors
            val shut = g.key in closed && g.title.isNotEmpty()
            Column(Modifier.fillMaxWidth().padding(bottom = 12.dp).slab(CARD).animateContentSize(HxMotion.smooth())) {
                if (g.title.isNotEmpty()) Row(Modifier.fillMaxWidth().clickable { toggle(g.key) }.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (g.repo != null) Icon("github", repoColor(g.repo), 15.dp)
                    else Icon("layers", c.textSecondary, 14.dp)
                    KText(g.title, c.text, 14, Modifier.padding(start = 8.dp).weight(1f), weight = FontWeight.SemiBold)
                    KText("${g.count}", c.textSecondary, 12)
                    Icon(if (shut) "chevron-right" else "chevron-down", c.textSecondary, 16.dp, Modifier.padding(start = 6.dp))
                }
                // 按截止看时分组是分区, 不再标分区; 派活方的组是 在做 / 已完成, 也不标; 其余维度标出分区以便区分生活与开发
                val showArea = !s.key.startsWith("due") && lead == null && s.groups.size > 1
                if (!shut) g.nodes.forEach { NodeRows(it, 0, closed, toggle, open, showRepo = showRepo && g.repo == null, showArea = showArea, lead = lead, tick = tick) }
            }
        }
    }
}

@Composable
private fun SectionHeader(s: TodoSection) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().background(c.page).padding(start = 16.dp, top = 16.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (s.repo != null) {
            Box(Modifier.size(9.dp).clip(SWATCH).background(repoColor(s.repo)))
            Spacer(Modifier.width(7.dp))
        }
        KText(s.title, c.text, 15, weight = FontWeight.SemiBold)
        KText(s.sub, c.textSecondary, 12, Modifier.padding(start = 8.dp))
    }
}

/** 看板维度切换: 分段 接下来 / 派活方 / 看板 / 列表, 选了列表再在下面一排标签里挑 分区 / 截止 / 日期 / 仓库。 */
@Composable
private fun AxisSwitch(axis: TodoAxis, set: (TodoAxis) -> Unit) {
    val list = axis in LIST_AXES
    KitSegment(TOP_AXES, if (list) TodoAxis.AREA else axis, { if (it == TodoAxis.AREA) "列表" else it.label }, { set(if (it == TodoAxis.AREA && list) axis else it) }, Modifier.padding(horizontal = PAD.dp, vertical = 8.dp), fill = true)
    if (list) KitChips(LIST_AXES, { it == axis }, { it.label }, set, Modifier.padding(horizontal = PAD.dp).padding(bottom = 4.dp), icon = { it.icon })
}

private val TOP_AXES = listOf(TodoAxis.NEXT, TodoAxis.LEAD, TodoAxis.STATE, TodoAxis.AREA)

@Composable
private fun FilterBar(f: TodoFilter, doneChip: Boolean, openSheet: () -> Unit, toggleStar: () -> Unit, toggleDone: () -> Unit) {
    val area = when {
        f.areas.isEmpty() -> "全部分区"
        f.areas.size == 1 -> f.areas.first()
        else -> "${f.areas.size} 个分区"
    }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = PAD.dp).padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        BarChip("layers", area, f.areas.isNotEmpty(), openSheet)
        BarChip("star", "重点", f.onlyStar, toggleStar)
        // 接下来不画已完成, 这个开关没意义
        if (doneChip) BarChip(if (f.showDone) "eye" else "eye-off", if (f.showDone) "已完成 显示" else "已完成 隐藏", f.showDone, toggleDone)
        BarChip("sliders-horizontal", "筛选", f.repos.isNotEmpty() || f.onlyIssue || f.prios.size < 3, openSheet)
    }
}

/** 筛选芯片: kit Chip (选中是文字色实心), 带图标。 */
@Composable
private fun BarChip(icon: String, label: String, on: Boolean, onClick: () -> Unit) = Chip(label, on, icon, onClick = onClick)

/** 进度刻度条 (活动卡读法): 已完成 / 进行中 / 搁置 按色占格, 剩下的暗格是还没动的; 右边等宽 完成 x / y。 */
@Composable
private fun Progress(rows: List<TodoRow>) {
    val c = Aioa.colors
    val n = rows.size.toFloat()
    val done = rows.count { it.finished }
    val doing = rows.count { it.state == TodoRow.STATE_DOING }
    val hold = rows.count { it.state == TodoRow.STATE_HOLD }
    Row(Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        TickMeter(
            listOf(TickPart(done / n, c.success, "完成"), TickPart(doing / n, c.accent, "进行中"), TickPart(hold / n, c.warning, "搁置")),
            Modifier.weight(1f), ticks = PROGRESS_TICKS, height = 10.dp,
        )
        KText("完成 $done / ${rows.size}", c.textSecondary, 12)
    }
}

/** 加载 / 空: 统一状态外壳, 左缘与卡片里的字对齐。 */
@Composable
private fun Empty(text: String, loading: Boolean = false) {
    Box(Modifier.fillMaxSize().padding(horizontal = (PAD * 2).dp, vertical = 16.dp)) { StateBody(if (loading) CardState.Loading else CardState.Empty, text, emptyIcon = "list-checks") {} }
}

/** 待办群顶上的 聊天 / 待办 切换。 */
@Composable
fun ChatTodoTabs(todo: Boolean, set: (Boolean) -> Unit) {
    Tabs(CHAT_TODO, if (todo) TAB_TODO else TAB_CHAT, { set(it == TAB_TODO) }, Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 6.dp))
}
