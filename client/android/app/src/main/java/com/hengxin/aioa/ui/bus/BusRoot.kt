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
import androidx.compose.foundation.lazy.LazyListScope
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
import com.hengxin.aioa.proto.UNCLASSIFIED_ID
import com.hengxin.aioa.proto.canNotifyDomain
import com.hengxin.aioa.proto.inScope
import com.hengxin.aioa.proto.titleOf
import com.hengxin.aioa.kit.ActivityFold
import com.hengxin.aioa.kit.ActivityItem
import com.hengxin.aioa.kit.BrandAvatar
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.HomeTopBar
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandSize
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.LocalBackdrop
import com.hengxin.aioa.kit.OfflineStrip
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PinFold
import com.hengxin.aioa.kit.PinPos
import com.hengxin.aioa.kit.LocalLiuli
import com.hengxin.aioa.kit.liuliCascade
import com.hengxin.aioa.kit.liuliToggle
import com.hengxin.aioa.kit.pinPos
import com.hengxin.aioa.kit.SearchCapsule
import com.hengxin.aioa.kit.Skeleton
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.kit.CONTENT_LAYER
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.rememberGlassState
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ErrorNote
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.ListDialog
import com.hengxin.aioa.ui.ListDialogs
import com.hengxin.aioa.ui.ListEntry
import com.hengxin.aioa.ui.ListFilter
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.chat.rememberSelfPhoto
import com.hengxin.aioa.ui.chat.selfMascotKey
import com.hengxin.aioa.ui.cloudagent.AvatarImage
import com.hengxin.aioa.ui.cloudagent.avatarIndex
import com.hengxin.aioa.ui.layoutList
import com.hengxin.aioa.ui.listTime
import com.hengxin.aioa.ui.settings.SettingsPage
import kotlinx.coroutines.delay
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

const val BUS_TITLE = "总线"
private val LIST_PAD = 14.dp
private const val TICK_MS = 1000L
private const val MAX_ENTER = 12
private const val SKELETONS = 4
private const val RECONNECT_MS = 5_000L
private const val PERCENT = 100

/** 顶左的相对日期 (#256): 今天 / 昨天 / 本周 (周一起) / M/d。 */
fun dayLabel(ts: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
    val d = Instant.ofEpochMilli(ts).atZone(zone).toLocalDate()
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return when {
        d == today -> "今天"
        d == today.minusDays(1) -> "昨天"
        !d.isBefore(today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))) && d.isBefore(today) -> "本周"
        else -> "${d.monthValue}/${d.dayOfMonth}"
    }
}

/** 进行中一条的头像: @我 用会话头像, 认得出的 Agent 用品牌, 其余用吉祥物。 */
@Composable
private fun NeedFace(n: Need, size: Dp) {
    val brand = when (n) {
        is Need.Task -> brandOf(n.task.agent, n.task.title)
        else -> null
    }
    when {
        n is Need.AtMe -> GroupAvatar(n.row.key, n.row.meta, size)
        brand != null -> BrandAvatar(brand, size)
        else -> AvatarImage(avatarIndex(n.id), size)
    }
}

/**
 * 首页 (v9 #256): 顶栏 (最新消息的相对日期 | 头像) + 细搜索 + 进行中折叠条 + 置顶组 + 会话列表 + 灵动岛 dock。
 * 项目 (#309): null 是总线 (全部会话); 私聊, 未归类平铺; 普通项目按 域 → 群 分段。返回: 在项目里先回总线; 再交给系统。
 */
@Composable
fun BusRoot(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, sheet: Island?, setSheet: (Island?) -> Unit, open: (BusPage) -> Unit, onSearch: () -> Unit) {
    val g = chat.groups
    var pinsOpen by rememberSaveable { mutableStateOf(false) }
    var activityOpen by rememberSaveable { mutableStateOf(false) }
    var project by rememberSaveable { mutableStateOf<String?>(null) }
    var closedDomains by remember { mutableStateOf(emptySet<String>()) }
    var dialog by remember { mutableStateOf<ListDialog?>(null) }
    LaunchedEffect(g.pendingInvite) { if (g.pendingInvite != null) dialog = ListDialog.Join }
    LaunchedEffect(g.pendingNewGroup) { if (g.pendingNewGroup) { g.pendingNewGroup = false; dialog = ListDialog.NewGroup } }
    val view by chat.projects.view.collectAsState()
    // 项目没了 (被移出, 删掉) 回总线; 视图还没到时不动
    val known = project.let { it == null || it == DM_PROJECT_ID || it == UNCLASSIFIED_ID || view.project(it) != null }
    LaunchedEffect(known, view.projects.isEmpty()) { if (!known && view.projects.isNotEmpty()) project = null }
    BackHandler(enabled = project != null) { project = null }
    val clock = produceState(System.currentTimeMillis()) { while (true) { delay(TICK_MS); value = System.currentTimeMillis() } }
    val live: (String) -> String? = remember(g, chat) { { key -> if (chat.online) g.presence.line(key, clock.value) else null } }
    val rows = g.rows()
    val scoped = if (project == null) rows else rows.filter { view.inScope(project, it.key) }
    val entered = project?.takeIf { it != DM_PROJECT_ID }?.let(view::project)
    val running = chat.feed.tasks.values.filter { it.state == Constants.TASK_RUNNING }.sortedByDescending { it.updated }
    val pinned = if (entered == null) scoped.filter { it.pinned }.sortedByDescending { it.order } else emptyList()
    // 总线: 置顶另成一组, 其余按最近; 私聊与未归类: 同样平铺; 普通项目: 域 → 群 分段 (projectSections)
    val rest = when {
        entered != null -> emptyList()
        project == null -> layoutList(rows, ListFilter(), true).filter { !(it is ListEntry.Conv && it.pinned) && it !is ListEntry.Fold }
        else -> scoped.filter { !it.pinned }.map { ListEntry.Conv(it, false) }
    }
    // 有需要我的事件落在这个会话里: 行的第二行开头写 "等你"
    val waiting = needs.mapNotNull { (it as? Need.Event)?.channel }.toSet()
    val cloudOn = hasCloudSpace(chat.spaces.spaces)
    val cloud = rememberCloudSummary(cloudOn && chat.online)
    // 岛的取样源 = 壁纸 + 列表 (列表登记在壁纸的源上, CONTENT_LAYER); 没有壁纸时只有列表
    val glass = rememberGlassState()
    val backdrop = LocalBackdrop.current ?: glass
    val latest = scoped.maxOfOrNull { it.order }?.takeIf { it > 0 }
    val activity = needs.map { n -> ActivityItem(n.id, n.title, n.meta, null, { setSheet(Island.Bell) }) { NeedFace(n, it) } } +
        running.map { t ->
            val brand = brandOf(t.agent, t.title)
            ActivityItem("task:${t.id}", t.title, t.progress?.let { "${(it * PERCENT).toInt()}%" }.orEmpty(), t.progress?.toFloat(), { open(BusPage(BusPage.Kind.AGENTS)) }) { size ->
                if (brand != null) BrandAvatar(brand, size) else AvatarImage(avatarIndex(t.agent), size)
            }
        }
    val navBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val conv: @Composable (GroupRowData, Int, PinPos?) -> Unit = { r, i, pin ->
        BusConvRow(r, live(r.key), r.key in waiting, { g.openGroup(r.key) }, { dialog = ListDialog.Actions(r.key) }, Modifier.liuliCascade(minOf(i, MAX_ENTER)), pin)
    }
    CompositionLocalProvider(LocalLiuli provides true) { Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER)) {
            HomeTopBar(latest?.let { dayLabel(it, clock.value) }.orEmpty(), { open(BusPage.Me) }, rememberSelfPhoto(), selfMascotKey)
            Box(Modifier.padding(horizontal = PAGE_MARGIN)) { SearchCapsule("搜索会话, 文件, 指令", onSearch) }
            if (!chat.online && chat.loaded) Offline(chat)
            val err = g.error ?: g.directory.error ?: g.tags.error
            if (err != null) ErrorNote(err, Modifier.fillMaxWidth().padding(horizontal = LIST_PAD, vertical = 4.dp), onDismiss = { g.clearError() })
            ActivityFold(activity, activityOpen, { activityOpen = !activityOpen }, Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp))
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 4.dp, bottom = IslandSize.reserve + navBottom)) {
                if (pinned.isNotEmpty()) {
                    item(key = "pins") { PinFold(pinned.size, pinsOpen, { pinsOpen = !pinsOpen }, Modifier.animateItem()) }
                    if (pinsOpen) pinned.forEachIndexed { i, r -> item(key = r.key) { Box(Modifier.animateItem(liuliToggle(), liuliToggle(), liuliToggle())) { conv(r, i, pinPos(i, pinned.size)) } } }
                }
                // 置顶之后: "系统" 一行, 再是 "云 Agent" 一行 (有云 Agent 空间时), 只在全部会话里
                if (project == null) fixedRows(system, cloudOn, cloud, open)
                if (entered != null) {
                    projectSections(entered, rows.associateBy { it.key }, g.directory.metas, closedDomains, { d ->
                        closedDomains = if (d in closedDomains) closedDomains - d else closedDomains + d
                    }, conv) { d -> if (view.canNotifyDomain(d.id)) dialog = ListDialog.DomainNotify(d) }
                }
                rest.forEachIndexed { i, e ->
                    item(key = e.key) {
                        val mod = Modifier.animateItem()
                        when (e) {
                            is ListEntry.Conv -> Box(mod) { conv(e.row, i, null) }
                            is ListEntry.Fold -> Unit
                        }
                    }
                }
                when {
                    rest.isNotEmpty() || pinned.isNotEmpty() || entered?.chats?.isNotEmpty() == true -> Unit
                    !chat.loaded -> repeat(SKELETONS) { i -> item(key = "sk$i") { Box(Modifier.padding(horizontal = LIST_PAD, vertical = 8.dp)) { Skeleton() } } }
                    project == null -> item(key = "empty") {
                        BusEmpty("0", "总线还没有消息") { HxButton("接入第一个来源", { open(BusPage(BusPage.Kind.ME, SettingsPage.SOURCES.name)) }) }
                    }
                    else -> item(key = "empty") { KitQuiet("这里暂时没有会话", Modifier.padding(horizontal = LIST_PAD, vertical = 16.dp)) }
                }
            }
        }
        HomeDock(
            chat, needs, system, sheet, setSheet, project, view.titleOf(project), { project = it }, open, { dialog = it },
            backdrop = backdrop,
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    } }
    ListDialogs(chat, dialog) { dialog = it }
}

private fun LazyListScope.fixedRows(system: List<SystemItem>, cloudOn: Boolean, cloud: CloudSummary, open: (BusPage) -> Unit) {
    if (system.isNotEmpty()) item(key = "system") { SystemRow(system) { open(BusPage(BusPage.Kind.SYSTEM)) } }
    if (cloudOn) item(key = "cloud") { CloudRow(cloud) { open(BusPage.Cloud) } }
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
