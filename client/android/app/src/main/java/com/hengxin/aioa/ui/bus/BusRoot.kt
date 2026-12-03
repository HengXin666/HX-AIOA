package com.hengxin.aioa.ui.bus

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.BusDesk
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.BusKey
import com.hengxin.aioa.kit.BusLens
import com.hengxin.aioa.kit.BusSize
import com.hengxin.aioa.kit.BusTopBar
import com.hengxin.aioa.kit.DropMenu
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.LensBar
import com.hengxin.aioa.kit.MenuEntry
import com.hengxin.aioa.kit.OfflineStrip
import com.hengxin.aioa.kit.Skeleton
import com.hengxin.aioa.kit.TaskCard
import com.hengxin.aioa.kit.enter
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.rememberGlassState
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.DomainPage
import com.hengxin.aioa.ui.ErrorNote
import com.hengxin.aioa.ui.ListDialog
import com.hengxin.aioa.ui.ListDialogs
import com.hengxin.aioa.ui.ListEntry
import com.hengxin.aioa.ui.ListFilter
import com.hengxin.aioa.ui.layoutList
import com.hengxin.aioa.ui.settings.SettingsPage
import com.hengxin.aioa.ui.toCard
import kotlinx.coroutines.delay

const val BUS_TITLE = "总线"
private val LIST_PAD = 14.dp
private const val TICK_MS = 1000L
private const val MAX_ENTER = 12
private const val SKELETONS = 4
private const val RECONNECT_MS = 5_000L
private const val K_UNREAD = "#unread"
private const val K_AT = "#at"
private const val K_TAG = "tag:"
private const val K_NEW_GROUP = "#new-group"
private const val K_NEW_FOLDER = "#new-folder"
private const val K_JOIN = "#join"
private const val K_FAV = "#fav"
private const val K_TAGS = "#tags"
private const val ON = "✓"

/**
 * S01 总线根: 顶栏 (连接状态 + 低频的搜索钮) + 会话列表 + 镜头条 + 总线台 (托盘 + 三个站键)。
 * 返回: 托盘展开先收起; 非 "全部" 镜头或开了过滤先回 "全部"; 再交给系统 (layouts-v2.md §2.5)。
 */
@Composable
fun BusRoot(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, trayOpen: Boolean, setTrayOpen: (Boolean) -> Unit, open: (BusPage) -> Unit, onIdentity: () -> Unit, onSearch: () -> Unit) {
    val g = chat.groups
    var lens by rememberSaveable { mutableStateOf(Lens.ALL) }
    var unreadOnly by rememberSaveable { mutableStateOf(false) }
    var atOnly by rememberSaveable { mutableStateOf(false) }
    var tag by rememberSaveable { mutableStateOf<String?>(null) }
    var pinsOpen by rememberSaveable { mutableStateOf(false) }
    var domain by rememberSaveable { mutableStateOf<String?>(null) }
    var dialog by remember { mutableStateOf<ListDialog?>(null) }
    var menu by remember { mutableStateOf(false) }
    val filter = BusFilter(unreadOnly, atOnly, tag)
    LaunchedEffect(g.pendingInvite) { if (g.pendingInvite != null) dialog = ListDialog.Join }
    LaunchedEffect(g.pendingNewGroup) { if (g.pendingNewGroup) { g.pendingNewGroup = false; dialog = ListDialog.NewGroup } }
    val tags = g.tags.tags
    LaunchedEffect(tags.keys) { if (tag != null && tag !in tags) tag = null }
    BackHandler(enabled = lens != Lens.ALL || filter.active) { lens = Lens.ALL; unreadOnly = false; atOnly = false; tag = null }
    BackHandler(enabled = trayOpen) { setTrayOpen(false) }
    val clock = produceState(System.currentTimeMillis()) { while (true) { delay(TICK_MS); value = System.currentTimeMillis() } }
    val live: (String) -> String? = remember(g, chat) { { key -> if (chat.online) g.presence.line(key, clock.value) else null } }
    val rows = g.rows()
    val running = chat.feed.tasks.values.filter { it.state == Constants.TASK_RUNNING }.sortedByDescending { it.updated }
    val tagged = tag?.let { tags[it]?.toSet() }
    val whole = lens == Lens.ALL && !filter.active
    val entries = if (whole) layoutList(rows, g.folders, ListFilter(), pinsOpen)
    else rows.filter { lensKeep(it, lens, filter, live(it.key) != null, tagged) }.sortedByDescending { it.order }.map { ListEntry.Conv(it, it.pinned) }
    // 有需要我的事件落在这个会话里: 行的第二行开头写 "等你"
    val waiting = needs.mapNotNull { (it as? Need.Event)?.channel }.toSet()
    val workingCount = rows.count { live(it.key) != null } + running.size
    val lenses = Lens.entries.map { BusLens(it.name, it.label, if (it == Lens.RUNNING) workingCount else 0) }
    val cloudOn = hasCloudSpace(chat.spaces.spaces)
    val cloud = rememberCloudSummary(cloudOn && chat.online)
    val glass = rememberGlassState()
    val density = LocalDensity.current
    var deskPx by remember { mutableIntStateOf(0) }
    val bottom = with(density) { deskPx.toDp() } + 8.dp
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().glassBackdrop(glass)) {
            BusTopBar(BUS_TITLE, if (chat.online) "在线" else "离线", chat.online, onSearch = onSearch)
            if (!chat.online && chat.loaded) Offline(chat)
            val err = g.error ?: g.directory.error ?: g.tags.error
            if (err != null) ErrorNote(err, Modifier.fillMaxWidth().padding(horizontal = LIST_PAD, vertical = 4.dp), onDismiss = { g.clearError() })
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = bottom)) {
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
                            is ListEntry.Domain -> BusDomainRow(e, { domain = e.name }, { dialog = ListDialog.DomainActions(e.name) }, mod)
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
                    else -> item(key = "empty") { KitQuiet(if (filter.active) "没有符合过滤的会话。长按会话可以打标签。" else "${lens.label} 里暂时没有会话", Modifier.padding(horizontal = LIST_PAD, vertical = 16.dp)) }
                }
            }
        }
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { deskPx = it.height }) {
            Box {
                LensBar(lenses, lens.name, { lens = Lens.valueOf(it) }, { menu = true }, filtering = filter.active)
                FilterMenu(menu, filter, tags.keys.toList(), with(density) { BusSize.lens.roundToPx() }, { menu = false }) { key ->
                    menu = false
                    when {
                        key == K_UNREAD -> unreadOnly = !unreadOnly
                        key == K_AT -> atOnly = !atOnly
                        key.startsWith(K_TAG) -> key.removePrefix(K_TAG).let { t -> tag = if (tag == t) null else t }
                        key == K_NEW_GROUP -> dialog = ListDialog.NewGroup
                        key == K_NEW_FOLDER -> dialog = ListDialog.NewFolder
                        key == K_JOIN -> dialog = ListDialog.Join
                        key == K_FAV -> g.favoritesOpen = true
                        key == K_TAGS -> dialog = ListDialog.Tags(null)
                    }
                }
            }
            BusDesk(
                stationKeys(open, onIdentity),
                backdrop = glass,
                tray = if (needs.isEmpty()) null else ({ Tray(chat, needs, trayOpen, setTrayOpen) { open(BusPage(BusPage.Kind.TRAY)) } }),
            )
        }
    }
    LaunchedEffect(domain, g.folders) { if (domain != null && g.folders.none { it.name == domain }) domain = null }
    domain?.takeIf { name -> g.folders.any { it.name == name } }?.let { name ->
        DomainPage(chat, name, live, { domain = null }) { dialog = ListDialog.Actions(it) }
    }
    ListDialogs(g, dialog) { dialog = it }
}

/** 台上的三个站键: 参与者 / 资源 / 我 (W1, W3 拍板); 长按 "我" 开身份 sheet (S18)。 */
fun stationKeys(open: (BusPage) -> Unit, onIdentity: () -> Unit): List<BusKey> = listOf(
    BusKey(BusPage.Kind.PEOPLE.name, PEOPLE_TITLE, "users", { open(BusPage.People) }),
    BusKey(BusPage.Kind.RESOURCES.name, RESOURCES_TITLE, "server", { open(BusPage.Resources) }),
    BusKey(BusPage.Kind.ME.name, ME_TITLE, "user", { open(BusPage.Me) }, onIdentity),
)

/** 过滤菜单 (镜头条右端 ≡): 未读, @我, 标签; 下面是列表的动作 (指令面板 S09 落地前先放这里)。 */
@Composable
private fun FilterMenu(visible: Boolean, filter: BusFilter, tags: List<String>, liftPx: Int, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val mark = { on: Boolean -> if (on) ON else "" }
    val entries = listOf(
        MenuEntry(K_UNREAD, "只看未读", "eye", hint = mark(filter.unread), label = "过滤"),
        MenuEntry(K_AT, "只看 @我", "at-sign", hint = mark(filter.atMe)),
    ) + tags.map { MenuEntry(K_TAG + it, it, "tag", hint = mark(filter.tag == it)) } + listOf(
        MenuEntry(K_NEW_GROUP, "新建群", "message-square-plus", divider = true),
        MenuEntry(K_JOIN, "加入群", "scan-line"),
        MenuEntry(K_NEW_FOLDER, "新建域", "layers"),
        MenuEntry(K_FAV, "收藏", "star"),
        MenuEntry(K_TAGS, "管理标签", "tag"),
    )
    DropMenu(visible, entries, { onPick(it.key) }, onDismiss, alignment = Alignment.BottomEnd, offset = IntOffset(0, -liftPx))
}

/** 离线条: 写明缓存到哪一刻, [重连] 后转圈到连上或 5 秒。 */
@Composable
private fun Offline(chat: ChatModel) {
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(busy) { if (busy) { delay(RECONNECT_MS); busy = false } }
    val last = chat.messages.lastOrNull()?.ts
    val text = if (last != null) "离线 · 已缓存到 ${com.hengxin.aioa.ui.listTime(last)}" else "离线 · 正在重连"
    OfflineStrip(text, { busy = true; chat.reconnect() }, Modifier.padding(vertical = 4.dp), busy)
}
