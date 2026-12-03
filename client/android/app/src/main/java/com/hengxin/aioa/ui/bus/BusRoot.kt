package com.hengxin.aioa.ui.bus

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.ActivityItem
import com.hengxin.aioa.kit.ActivityStrip
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaMotion
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.DropMenu
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandSize
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.LocalBackdrop
import com.hengxin.aioa.kit.MenuEntry
import com.hengxin.aioa.kit.OfflineStrip
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.SearchCapsule
import com.hengxin.aioa.kit.Skeleton
import com.hengxin.aioa.kit.TaskCard
import com.hengxin.aioa.kit.WorkspaceHeader
import com.hengxin.aioa.kit.enter
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.rememberGlassState
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ErrorNote
import com.hengxin.aioa.ui.ListDialog
import com.hengxin.aioa.ui.ListDialogs
import com.hengxin.aioa.ui.ListEntry
import com.hengxin.aioa.ui.ListFilter
import com.hengxin.aioa.ui.domainRows
import com.hengxin.aioa.ui.layoutList
import com.hengxin.aioa.ui.listTime
import com.hengxin.aioa.ui.settings.SettingsPage
import com.hengxin.aioa.ui.toCard
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

const val BUS_TITLE = "总线"
private val LIST_PAD = 14.dp
private const val TICK_MS = 1000L
private const val MAX_ENTER = 12
private const val SKELETONS = 4
private const val RECONNECT_MS = 5_000L
private const val PERCENT = 100
private const val K_LENS = "lens:"
private const val K_UNREAD = "#unread"
private const val K_AT = "#at"
private const val K_TAG = "tag:"
private const val ON = "✓"

/**
 * 首页 (v9 #255 §5.1): 顶栏 (工作区名 + 副标题 | 头像) + 搜索胶囊 + 活动条 + 会话列表 + 灵动岛 dock。
 * 工作区: null 是全部会话, 否则是一个域。返回: 非 "全部" 镜头, 开了过滤或在某个域里先回全部会话; 再交给系统。
 */
@Composable
fun BusRoot(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, sheet: Island?, setSheet: (Island?) -> Unit, open: (BusPage) -> Unit, onSearch: () -> Unit) {
    val g = chat.groups
    var lens by rememberSaveable { mutableStateOf(Lens.ALL) }
    var unreadOnly by rememberSaveable { mutableStateOf(false) }
    var atOnly by rememberSaveable { mutableStateOf(false) }
    var tag by rememberSaveable { mutableStateOf<String?>(null) }
    var pinsOpen by rememberSaveable { mutableStateOf(false) }
    var workspace by rememberSaveable { mutableStateOf<String?>(null) }
    var dialog by remember { mutableStateOf<ListDialog?>(null) }
    var menu by remember { mutableStateOf(false) }
    val filter = BusFilter(unreadOnly, atOnly, tag)
    LaunchedEffect(g.pendingInvite) { if (g.pendingInvite != null) dialog = ListDialog.Join }
    LaunchedEffect(g.pendingNewGroup) { if (g.pendingNewGroup) { g.pendingNewGroup = false; dialog = ListDialog.NewGroup } }
    val tags = g.tags.tags
    LaunchedEffect(tags.keys) { if (tag != null && tag !in tags) tag = null }
    val folder = workspace?.let { w -> g.folders.firstOrNull { it.name == w } }
    LaunchedEffect(g.folders) { if (workspace != null && folder == null) workspace = null }
    BackHandler(enabled = lens != Lens.ALL || filter.active || workspace != null) { lens = Lens.ALL; unreadOnly = false; atOnly = false; tag = null; workspace = null }
    val clock = produceState(System.currentTimeMillis()) { while (true) { delay(TICK_MS); value = System.currentTimeMillis() } }
    val live: (String) -> String? = remember(g, chat) { { key -> if (chat.online) g.presence.line(key, clock.value) else null } }
    val rows = g.rows()
    val scoped = if (folder == null) rows else domainRows(rows, folder)
    val running = chat.feed.tasks.values.filter { it.state == Constants.TASK_RUNNING }.sortedByDescending { it.updated }
    val tagged = tag?.let { tags[it]?.toSet() }
    val plain = lens == Lens.ALL && !filter.active
    val whole = plain && folder == null
    val entries = when {
        whole -> layoutList(rows, g.folders, ListFilter(), pinsOpen)
        plain -> scoped.map { ListEntry.Conv(it, it.pinned) }
        else -> scoped.filter { lensKeep(it, lens, filter, live(it.key) != null, tagged) }.sortedByDescending { it.order }.map { ListEntry.Conv(it, it.pinned) }
    }
    // 有需要我的事件落在这个会话里: 行的第二行开头写 "等你"
    val waiting = needs.mapNotNull { (it as? Need.Event)?.channel }.toSet()
    val workingCount = rows.count { live(it.key) != null } + running.size
    val cloudOn = hasCloudSpace(chat.spaces.spaces)
    val cloud = rememberCloudSummary(cloudOn && chat.online)
    val glass = rememberGlassState()
    val listState = rememberLazyListState()
    val stamps = entries.associate { it.key to entryTs(it) }
    val scrollTime = rememberScrollTime(listState, stamps)
    val status = when {
        !chat.online -> "离线"
        workingCount > 0 -> "今天 · $workingCount 个 Agent 在干活"
        else -> "在线"
    }
    val activity = needs.map { n -> ActivityItem(n.id, n.icon, n.title, n.meta) { setSheet(Island.Bell) } } +
        running.map { t -> ActivityItem("task:${t.id}", "bot", t.title, t.progress?.let { "${(it * PERCENT).toInt()}%" }.orEmpty(), t.progress?.toFloat()) { open(BusPage(BusPage.Kind.AGENTS)) } }
    val navBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().glassBackdrop(glass)) {
            WorkspaceHeader(workspace ?: BUS_TITLE, scrollTime ?: status, Me.name ?: BUS_TITLE, chat.online, { setSheet(Island.Switch) }, { open(BusPage.Me) })
            Box(Modifier.padding(horizontal = PAGE_MARGIN)) {
                SearchCapsule("搜索会话, 文件, 指令", onSearch) {
                    Box(Modifier.size(40.dp).pointerTap { menu = true }, contentAlignment = Alignment.Center) {
                        Icon("sliders-horizontal", if (filter.active || lens != Lens.ALL) Aioa.colors.accent else Aioa.colors.textSecondary, 18.dp)
                    }
                }
                FilterMenu(menu, lens, filter, tags.keys.toList(), { menu = false }) { key ->
                    menu = false
                    when {
                        key.startsWith(K_LENS) -> lens = Lens.valueOf(key.removePrefix(K_LENS))
                        key == K_UNREAD -> unreadOnly = !unreadOnly
                        key == K_AT -> atOnly = !atOnly
                        key.startsWith(K_TAG) -> key.removePrefix(K_TAG).let { t -> tag = if (tag == t) null else t }
                    }
                }
            }
            if (!chat.online && chat.loaded) Offline(chat)
            val err = g.error ?: g.directory.error ?: g.tags.error
            if (err != null) ErrorNote(err, Modifier.fillMaxWidth().padding(horizontal = LIST_PAD, vertical = 4.dp), onDismiss = { g.clearError() })
            ActivityStrip(activity, { setSheet(Island.Bell) }, Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp))
            LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(top = 4.dp, bottom = IslandSize.reserve + navBottom)) {
                if (lens == Lens.RUNNING) running.forEach { t ->
                    item(key = "task:${t.id}") { Box(Modifier.padding(horizontal = LIST_PAD, vertical = 4.dp)) { TaskCard(t.toCard(chat.feed.pending[t.id])) } }
                }
                val pins = if (whole) entries.indexOfFirst { !(it is ListEntry.Conv && it.pinned) && it !is ListEntry.Fold }.let { if (it < 0) entries.size else it } else 0
                // 置顶之后: "系统" 一行, 再是 "云 Agent" 一行 (有云 Agent 空间时)
                val fixed: androidx.compose.foundation.lazy.LazyListScope.() -> Unit = {
                    if (system.isNotEmpty()) item(key = "system") { SystemRow(system) { open(BusPage(BusPage.Kind.SYSTEM)) } }
                    if (cloudOn) item(key = "cloud") { CloudRow(cloud) { open(BusPage.Cloud) } }
                }
                entries.forEachIndexed { i, e ->
                    if (whole && i == pins) fixed()
                    item(key = e.key) {
                        val mod = Modifier.animateItem().enter(minOf(i, MAX_ENTER))
                        when (e) {
                            is ListEntry.Conv -> BusConvRow(e.row, e.pinned, live(e.row.key), e.row.key in waiting, { g.openGroup(e.row.key) }, { dialog = ListDialog.Actions(e.row.key) }, mod)
                            is ListEntry.Domain -> BusDomainRow(e, { workspace = e.name }, { dialog = ListDialog.DomainActions(e.name) }, mod)
                            is ListEntry.Fold -> BusFoldRow(e, { pinsOpen = !pinsOpen }, mod)
                        }
                    }
                }
                if (whole && entries.size == pins) fixed()
                when {
                    entries.isNotEmpty() || (lens == Lens.RUNNING && running.isNotEmpty()) -> Unit
                    !chat.loaded -> repeat(SKELETONS) { i -> item(key = "sk$i") { Box(Modifier.padding(horizontal = LIST_PAD, vertical = 8.dp)) { Skeleton() } } }
                    whole -> item(key = "empty") {
                        BusEmpty("0", "总线还没有消息") { HxButton("接入第一个来源", { open(BusPage(BusPage.Kind.ME, SettingsPage.SOURCES.name)) }) }
                    }
                    else -> item(key = "empty") { KitQuiet(if (filter.active) "没有符合过滤的会话。长按会话可以打标签。" else "这里暂时没有会话", Modifier.padding(horizontal = LIST_PAD, vertical = 16.dp)) }
                }
            }
        }
        HomeDock(
            chat, needs, system, sheet, setSheet, workspace, { workspace = it }, open, { dialog = it },
            backdrop = LocalBackdrop.current ?: glass,
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    }
    ListDialogs(g, dialog) { dialog = it }
}

/** 一项列表的时间: 会话取最后一条, 域取最近的那个群。 */
private fun entryTs(e: ListEntry): Long? = when (e) {
    is ListEntry.Conv -> e.row.last?.ts
    is ListEntry.Domain -> e.latest?.last?.ts
    is ListEntry.Fold -> null
}

/** 滚动时顶左副标题写最上面那行的时间; 停下 350ms 后回到 null (调用方显示状态)。 */
@Composable
private fun rememberScrollTime(state: LazyListState, stamps: Map<String, Long?>): String? {
    var ts by remember { mutableStateOf<Long?>(null) }
    val latest by rememberUpdatedState(stamps)
    LaunchedEffect(state) {
        snapshotFlow { state.isScrollInProgress to state.firstVisibleItemIndex }.collectLatest { (moving, _) ->
            if (moving) {
                val key = state.layoutInfo.visibleItemsInfo.firstOrNull()?.key as? String
                latest[key]?.let { ts = it }
            } else {
                delay(AioaMotion.SCROLL_SETTLE_MS)
                ts = null
            }
        }
    }
    return ts?.let { listTime(it) }
}

/** 过滤菜单 (搜索胶囊右端): 镜头 (全部 / 对话 / 运行中 / 来源) 与过滤 (未读, @我, 标签)。 */
@Composable
private fun FilterMenu(visible: Boolean, lens: Lens, filter: BusFilter, tags: List<String>, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val mark = { on: Boolean -> if (on) ON else "" }
    val lenses = Lens.entries.mapIndexed { i, l -> MenuEntry(K_LENS + l.name, l.label, if (l == Lens.RUNNING) "bot" else "inbox", hint = mark(lens == l), label = if (i == 0) "镜头" else "") }
    val entries = lenses + listOf(
        MenuEntry(K_UNREAD, "只看未读", "eye", hint = mark(filter.unread), label = "过滤", divider = true),
        MenuEntry(K_AT, "只看 @我", "at-sign", hint = mark(filter.atMe)),
    ) + tags.map { MenuEntry(K_TAG + it, it, "tag", hint = mark(filter.tag == it)) }
    DropMenu(visible, entries, { onPick(it.key) }, onDismiss, alignment = Alignment.TopEnd, offset = IntOffset(0, 0))
}

/** 离线条: 写明缓存到哪一刻, [重连] 后转圈到连上或 5 秒。 */
@Composable
private fun Offline(chat: ChatModel) {
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(busy) { if (busy) { delay(RECONNECT_MS); busy = false } }
    val last = chat.messages.lastOrNull()?.ts
    val text = if (last != null) "离线 · 已缓存到 ${listTime(last)}" else "离线 · 正在重连"
    OfflineStrip(text, { busy = true; chat.reconnect() }, Modifier.padding(vertical = 4.dp), busy)
}
