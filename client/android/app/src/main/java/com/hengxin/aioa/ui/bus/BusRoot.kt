package com.hengxin.aioa.ui.bus

import com.hengxin.hxui.KitLoading
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.proto.DM_PROJECT_ID
import com.hengxin.aioa.proto.canNotifyDomain
import com.hengxin.aioa.proto.inFold
import com.hengxin.aioa.proto.inScope
import com.hengxin.aioa.proto.landing
import com.hengxin.aioa.proto.ownsActivity
import com.hengxin.aioa.proto.workspaceOf
import com.hengxin.aioa.proto.titleOf
import com.hengxin.aioa.kit.ActivityFold
import com.hengxin.aioa.kit.ActivityItem
import com.hengxin.aioa.kit.BrandAvatar
import com.hengxin.aioa.kit.HomeTopBar
import com.hengxin.aioa.kit.TOP_FACE
import com.hengxin.aioa.kit.WsFace
import com.hengxin.hxui.HxButton
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandSize
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.LocalBackdrop
import com.hengxin.aioa.kit.OfflineStrip
import com.hengxin.hxui.PAGE_MARGIN
import com.hengxin.aioa.kit.PinFold
import com.hengxin.hxui.hxItem
import com.hengxin.aioa.kit.PinPos
import com.hengxin.hxui.LocalLiuli
import com.hengxin.hxui.liuliCascade
import com.hengxin.hxui.liuliToggle
import com.hengxin.aioa.kit.pinPos
import com.hengxin.aioa.kit.SearchCapsule
import com.hengxin.hxui.SwipeReveal
import com.hengxin.aioa.proto.swipe
import com.hengxin.aioa.kit.brandOf
import com.hengxin.hxui.CONTENT_LAYER
import com.hengxin.hxui.glassBackdrop
import com.hengxin.hxui.rememberGlassState
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ErrorNote
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.ListDialog
import com.hengxin.aioa.ui.ListDialogs
import com.hengxin.aioa.ui.ListEntry
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.chat.rememberSelfPhoto
import com.hengxin.aioa.ui.listTime
import com.hengxin.aioa.ui.carriedChannels
import com.hengxin.aioa.ui.listedRows
import com.hengxin.aioa.ui.rememberAllMounts
import com.hengxin.aioa.ui.settings.SettingsPage
import kotlinx.coroutines.delay

private val LIST_PAD = 14.dp
private const val TICK_MS = 1000L
private const val MAX_ENTER = 12
private const val SKELETONS = 4
private const val RECONNECT_MS = 5_000L
private const val PERCENT = 100

/** 进行中一条的头像: @我 用会话头像, Agent 任务认得出品牌用品牌, 认不出画二次元头像 (#757); 通知类事件画中性人形。 */
@Composable
private fun NeedFace(n: Need, size: Dp) {
    val brand = when (n) {
        is Need.Task -> brandOf(n.task.agent, n.task.title)
        else -> null
    }
    when {
        n is Need.AtMe -> GroupAvatar(n.row.key, n.row.meta, size)
        brand != null -> BrandAvatar(brand, size)
        n is Need.Task -> com.hengxin.aioa.kit.KitAvatar(n.task.agent, size, com.hengxin.aioa.kit.Face.Agent(null))
        else -> com.hengxin.aioa.kit.KitAvatar(n.id, size, com.hengxin.aioa.kit.Face.Other())
    }
}

/**
 * 首页 (v9 #256): 顶栏 (项目名, 上方小字工作区 | 头像) + 细搜索 + 进行中折叠条 + 本项目的会话 + 灵动岛 dock。
 * 项目之间绝对隔离 (#334): 首页永远在一个项目里, 只列它的会话; 私聊平铺, 普通项目按 域 → 群 分段。
 * 没有跨项目的 "全部会话", 返回直接交给系统; 打开 App 回上次进入的项目, 没有就是私聊。
 */
@Composable
fun BusRoot(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, sheet: Island?, setSheet: (Island?) -> Unit, open: (BusPage) -> Unit, onSearch: () -> Unit) {
    val g = chat.groups
    var pinsOpen by rememberSaveable { mutableStateOf(false) }
    var activityOpen by rememberSaveable { mutableStateOf(false) }
    var closedDomains by remember { mutableStateOf(emptySet<String>()) }
    var dialog by remember { mutableStateOf<ListDialog?>(null) }
    LaunchedEffect(g.pendingInvite) { if (g.pendingInvite != null) dialog = ListDialog.Join }
    LaunchedEffect(g.pendingNewGroup) { if (g.pendingNewGroup) { g.pendingNewGroup = false; dialog = ListDialog.NewGroup } }
    val view by chat.projects.view.collectAsState()
    val last by chat.projects.entered.collectAsState()
    // 上次的项目没了 (被移出, 删掉) 落到私聊
    val project = view.landing(last)
    val clock = produceState(System.currentTimeMillis()) { while (true) { delay(TICK_MS); value = System.currentTimeMillis() } }
    val live: (String) -> String? = remember(g, chat) { { key -> if (chat.online && g.presence.has(key)) g.presence.line(key, clock.value) else null } }
    // 插件空间接管了的群 (#2284, 如邮件群) 不列
    val mounts = rememberAllMounts()
    val rows = listedRows(g.rows(), mounts)
    val scoped = rows.filter { view.inScope(project, it.key) }
    val entered = view.project(project)?.takeIf { it.id != DM_PROJECT_ID }
    val pinned = if (entered == null) scoped.filter { it.pinned }.sortedByDescending { it.order } else emptyList()
    val rest = if (entered == null) scoped.filter { !it.pinned }.sortedByDescending { it.order }.map { ListEntry.Conv(it, false) } else emptyList()
    // 铃铛只算本项目 (不在会话里的 Agent 任务归私聊); 进行中折叠条只放会话在本项目里的, 任务的会话来自 taskChannel
    val mine = needs.filter { view.ownsActivity(project, it.channel) }
    val running = chat.feed.tasks.values.filter { it.state == Constants.TASK_RUNNING && view.inFold(project, chat.feed.taskChannel[it.id]) }.sortedByDescending { it.updated }
    // 有需要我的事件落在这个会话里: 行的第二行开头写 "等你"
    val waiting = mine.mapNotNull { it.channel }.toSet()
    // 岛的取样源 = 壁纸 + 列表 (列表登记在壁纸的源上, CONTENT_LAYER); 没有壁纸时只有列表
    val glass = rememberGlassState()
    val backdrop = LocalBackdrop.current ?: glass
    val activity = mine.filter { view.inFold(project, it.channel) }.map { n -> ActivityItem(n.id, n.title, n.meta, null, { setSheet(Island.Bell) }) { NeedFace(n, it) } } +
        running.map { t ->
            val brand = brandOf(t.agent, t.title)
            ActivityItem("task:${t.id}", t.title, t.progress?.let { "${(it * PERCENT).toInt()}%" }.orEmpty(), t.progress?.toFloat(), { open(BusPage(BusPage.Kind.AGENTS)) }) { size ->
                com.hengxin.aioa.kit.KitAvatar(t.agent, size, com.hengxin.aioa.kit.Face.Agent(brand))
            }
        }
    val navBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    // 左滑 (#359): 同一时间只开一行; 按钮来自 proto/RowActions.kt
    var swiped by remember { mutableStateOf<String?>(null) }
    val copy = copier(chat)
    val conv: @Composable (GroupRowData, Int, PinPos?) -> Unit = { r, i, pin ->
        val acts = revealOf(groupFacts(chat, r.key, r.unread).swipe()) { a -> runGroupAct(chat, r.key, a, { dialog = it }, copy) }
        SwipeReveal(swiped == r.key, { o -> swiped = if (o) r.key else if (swiped == r.key) null else swiped }, acts, null) {
            BusConvRow(r, live(r.key), r.key in waiting, { g.openGroup(r.key) }, { dialog = ListDialog.Actions(r.key) }, Modifier.liuliCascade(minOf(i, MAX_ENTER)), pin)
        }
    }
    CompositionLocalProvider(LocalLiuli provides true) { Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER)) {
            HomeTopBar(view.titleOf(project), { open(BusPage.Me) }, rememberSelfPhoto(), Me.label, overline = view.workspaceOf(project), lead = entered?.let { p -> { WsFace(p.icon.orEmpty(), p.name, TOP_FACE) } })
            Box(Modifier.padding(horizontal = PAGE_MARGIN)) { SearchCapsule("搜索会话, 文件, 指令", onSearch) }
            if (!chat.online && chat.loaded && chat.settled) Offline(chat)
            val err = g.error ?: g.directory.error ?: g.tags.error
            if (err != null) ErrorNote(err, Modifier.fillMaxWidth().padding(horizontal = LIST_PAD, vertical = 4.dp), onDismiss = { g.clearError() })
            if (activity.isNotEmpty()) ActivityFold(activity, activityOpen, { activityOpen = !activityOpen }, Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp))
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 4.dp, bottom = IslandSize.reserve + navBottom)) {
                if (pinned.isNotEmpty()) {
                    item(key = "pins") { PinFold(pinned.size, pinsOpen, { pinsOpen = !pinsOpen }, hxItem()) }
                    if (pinsOpen) pinned.forEachIndexed { i, r -> item(key = r.key) { Box(Modifier.animateItem(liuliToggle(), liuliToggle(), liuliToggle())) { conv(r, i, pinPos(i, pinned.size)) } } }
                }
                if (entered != null) {
                    projectSections(entered, rows.associateBy { it.key }, g.directory.metas, closedDomains, carriedChannels(g.directory.metas.values, mounts), { d ->
                        closedDomains = if (d in closedDomains) closedDomains - d else closedDomains + d
                    }, conv) { d ->
                        val chats = entered.chats.filter { it.domain == d.id }.map { it.channel }
                        val unread = chats.sumOf { c -> rows.firstOrNull { it.key == c }?.unread ?: 0 }
                        if (unread > 0 || entered.manage || view.canNotifyDomain(d.id)) dialog = ListDialog.DomainActions(d, entered.id, chats, unread)
                    }
                }
                rest.forEachIndexed { i, e -> item(key = e.key) { Box(hxItem()) { conv(e.row, i, null) } } }
                when {
                    rest.isNotEmpty() || pinned.isNotEmpty() || entered?.chats?.isNotEmpty() == true -> Unit
                    !chat.loaded -> item(key = "loading") { KitLoading(Modifier.padding(horizontal = LIST_PAD, vertical = 8.dp), rows = SKELETONS) }
                    rows.isEmpty() -> item(key = "empty") {
                        KitQuiet("还没有消息, 接入一个来源后消息会出现在这里", Modifier.padding(horizontal = LIST_PAD, vertical = 16.dp)) { HxButton("接入第一个来源", { open(BusPage(BusPage.Kind.ME, SettingsPage.SOURCES.name)) }) }
                    }
                    else -> item(key = "empty") { KitQuiet("这个项目暂时没有会话", Modifier.padding(horizontal = LIST_PAD, vertical = 16.dp)) }
                }
            }
        }
        HomeDock(
            chat, mine, system, sheet, setSheet, project, view.titleOf(project), scoped.sumOf { it.alerts }, chat.projects::enter, open, { dialog = it },
            backdrop = backdrop,
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    } }
    ListDialogs(chat, dialog, { id -> open(BusPage(BusPage.Kind.PROJECT, id)) }) { dialog = it }
}

/** 离线条: 写明缓存到哪一刻, [重连] 后转圈到连上或 5 秒。 */
@Composable
private fun Offline(chat: ChatModel) {
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(busy) { if (busy) { delay(RECONNECT_MS); busy = false } }
    val last = chat.messages.lastOrNull()?.ts
    val text = if (last != null) "离线 · 已缓存到 ${listTime(last)}" else "离线 · 正在重连"
    // 后台常驻被省电策略限制时连接会被系统掐断 (#1301): 离线条直接给去设置的入口
    val context = androidx.compose.ui.platform.LocalContext.current
    val limited = remember { !context.getSystemService(android.os.PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName) }
    OfflineStrip(text, { busy = true; chat.reconnect() }, Modifier.padding(vertical = 4.dp), busy, chat.setup.takeIf { limited })
}
