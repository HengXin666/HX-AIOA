package com.hengxin.aioa.ui.chat

import com.hengxin.hxui.rememberKitCopy
import com.hengxin.hxui.KitMenu
import com.hengxin.hxui.KitMenuItem
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.PAGE_MARGIN
import com.hengxin.aioa.ui.groupinfo.GiSection
import com.hengxin.hxui.page
import com.hengxin.aioa.Constants
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import com.hengxin.hxui.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import com.hengxin.hxui.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HomeRow
import com.hengxin.hxui.HomeSection
import com.hengxin.hxui.AioaShape
import com.hengxin.aioa.kit.HomeSpace
import com.hengxin.hxui.Icon
import com.hengxin.hxui.LiveDot
import com.hengxin.hxui.SoftTag
import com.hengxin.aioa.kit.SpaceTabs
import com.hengxin.hxui.hxPalette
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.agents.AgentsSection
import androidx.compose.foundation.layout.size
import com.hengxin.aioa.ui.groupinfo.GiBar
import com.hengxin.aioa.ui.groupinfo.GiNote
import com.hengxin.aioa.ui.groupinfo.SearchBox
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private const val TAB_MEMBERS = "m"
private const val TAB_AGENTS = "a"
private const val SEARCH_DEBOUNCE_MS = 300L
private const val FACE = 40
private const val MEMBERS = "成员"

fun roleLabel(role: String): String = when (role) {
    ROLE_OWNER -> "群主"
    ROLE_ADMIN -> "管理员"
    else -> MEMBERS
}

/** 成员与 Agent (#137 #130): 两个标签, 搜索走服务端 q, 滚到底加载下一页, Agent 段与群成员段 (群主 · 管理员排前), 邀请链接。 */
@Composable
fun RoomMembersPage(model: ChatModel, group: String, agentsTab: Boolean, onBack: () -> Unit, openAgent: (String) -> Unit) {
    val dir = model.groups.directory
    val meta = dir.metas[group]
    val context = LocalContext.current.applicationContext
    val api = remember { RoomApi(context) }
    val scope = rememberCoroutineScope()
    val myRole = meta?.role ?: ROLE_OWNER
    val manage = myRole == ROLE_OWNER || myRole == ROLE_ADMIN
    val dm = meta?.isDm == true
    val showAgents = !dm && myRole == ROLE_OWNER
    var tab by rememberSaveable { mutableStateOf(if (agentsTab && showAgents) TAB_AGENTS else TAB_MEMBERS) }
    var q by rememberSaveable { mutableStateOf("") }
    var members by remember { mutableStateOf<List<RoomMember>>(emptyList()) }
    var next by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var invite by remember { mutableStateOf<RoomInvite?>(null) }
    val presence = PeopleOnline.snapshot()
    val now = com.hengxin.aioa.ui.agents.rememberNow()
    // 群里的外接 Agent 排在成员最前面 (#661, 同 Web 右栏): 状态按在听 / 处理中, 没接入的只有接入人看得到; 点开临时对话
    // 有桥接 Agent 时页面开着每分钟重读一次, 网关连通 (#861) 跟着变; 重读失败留着旧的
    var reachTick by remember(group) { mutableStateOf(0) }
    val ctxRoom by androidx.compose.runtime.produceState<com.hengxin.aioa.proto.CtxRoomBots?>(null, group, com.hengxin.aioa.ui.ctx.CtxRoomKey.of(meta), meta?.ctx, reachTick) {
        value = if (dm || meta?.ctx == false) null else com.hengxin.aioa.ui.ctx.CtxApi(context).room(group).getOrNull() ?: value.takeIf { reachTick > 0 }
    }
    val bridged = ctxRoom?.bots?.any { it.joined && (it.target != null || it.bridged) } == true
    val started = com.hengxin.aioa.ui.groupinfo.rememberStarted()
    LaunchedEffect(group, bridged, started) {
        while (bridged && started) {
            kotlinx.coroutines.delay(com.hengxin.aioa.proto.GatewayOnline.POLL_MS)
            reachTick++
        }
    }
    var chatWith by remember { mutableStateOf<com.hengxin.aioa.proto.CtxChatBot?>(null) }
    var pollWith by remember { mutableStateOf<String?>(null) }
    val heard = model.groups.presence.listeners(group, now).flatMap { listOf(it.id, it.name) }.toSet()
    // 我接入的云 Agent 行下面接额度 (#688, 切点 ui.chat.rail.agent.quota, 同 Web 右栏)
    val busy = model.groups.presence.busy(group, now)
    val quota = rememberRailQuota(ctxRoom?.bots.orEmpty(), busy)
    // 已接入的行带它在做的活 (#789): 服务端给的卡, 加上这个群打开着时已加载消息里的卡
    val cards = if (model.groups.open == group) com.hengxin.aioa.ui.ctx.threadCards(model.groups.messages) else emptyList()
    val rail = ctxRoom?.let { r -> com.hengxin.aioa.ui.ctx.railAgents(r, heard, busy, cards, now, Me.uid).map { a -> r.bots.firstOrNull { it.id == a.id }?.let { a.copy(quota = quota(it)) } ?: a } }.orEmpty()
    val apply = { p: MemberPage, more: Boolean -> members = if (more) (members + p.members).distinctBy { it.id } else p.members; next = p.next; error = null }
    // 同一时间只跑一个请求 (#139): 搜索词变了先取消旧的, 晚到的旧结果也不认
    val job = remember { arrayOfNulls<kotlinx.coroutines.Job>(1) }
    val run: (Boolean, String?) -> Unit = { append, cur ->
        val want = q
        job[0]?.cancel()
        job[0] = scope.launch {
            loading = true
            try {
                api.page(group, cursor = cur, q = want).onSuccess { if (want == q) apply(it, append) }.onFailure { if (want == q) error = it.message }
            } finally {
                if (want == q) loading = false
            }
        }
    }
    val reload: () -> Unit = { run(false, null) }
    val more: () -> Unit = {
        val cur = next
        if (cur != null && !loading) run(true, cur)
    }
    LaunchedEffect(group, meta?.updated, q) {
        if (meta?.shared != true) return@LaunchedEffect
        if (q.isBlank()) withContext(Dispatchers.IO) { api.cached(group) }?.let { if (members.isEmpty()) apply(it, false) } else delay(SEARCH_DEBOUNCE_MS)
        reload()
    }
    val act: (suspend () -> Result<Unit>) -> Unit = { call -> scope.launch { call().onSuccess { reload(); dir.refreshChats() }.onFailure { error = it.message } } }
    val doInvite = { scope.launch { api.invite(group).onSuccess { invite = it }.onFailure { error = it.message } }; Unit }
    Column(Modifier.fillMaxSize().background(Aioa.colors.page)) {
        GiBar("成员与 Agent", meta?.title ?: group, onBack, if (manage && !dm) "user-plus" else "", doInvite)
        if (showAgents) {
            SpaceTabs(listOf(HomeSpace(TAB_MEMBERS, MEMBERS, "", badge = meta?.members ?: 0), HomeSpace(TAB_AGENTS, Constants.CLOUD_AGENT, "", badge = if (ctxRoom != null) rail.size else meta?.agents?.size ?: 0)), tab, { tab = it })
        }
        val list = rememberLazyListState()
        val atEnd by remember { derivedStateOf { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index == list.layoutInfo.totalItemsCount - 1 } }
        LaunchedEffect(atEnd, next, tab) { if (atEnd && tab == TAB_MEMBERS) more() }
        LazyColumn(Modifier.weight(1f).padding(horizontal = PAGE_MARGIN), state = list) {
            if (tab == TAB_AGENTS) {
                // Agent 操作的错误记在群目录上 (#139: 之前这个标签下出错看不到)
                dir.error?.let { e -> item { GiNote(e, Aioa.colors.danger) } }
                item { AgentsSection(model, group, meta?.agents.orEmpty(), openAgent) }
                return@LazyColumn
            }
            item { SearchBox(q, "搜索成员") { q = it } }
            if (q.isBlank() && rail.isNotEmpty()) item {
                com.hengxin.hxui.SectionTitle(com.hengxin.aioa.proto.AgentKinds.UNKNOWN, rail.size)
                RailAgentsView(rail, { r -> if (r.poll) pollWith = r.name else chatWith = ctxRoom?.bots?.firstOrNull { it.id == r.id } }, photo = { rememberAvatarBitmap(it) })
            }
            error?.let { e -> item { GiNote(e, Aioa.colors.danger) } }
            if (meta?.shared != true) {
                item { GiSection(MEMBERS, 1) { GiNote("现在只有你自己。生成邀请链接发给别人, 对方注册或登录后就进群; 消息只存一份, 所有人实时收到。") } }
            } else {
                // 一段 "群成员", 群主与管理员排前并带身份标 (#661, 同 Web 右栏与 @ 候选的段名)
                val sorted = members.sortedBy { if (it.role == ROLE_OWNER) 0 else if (it.role == ROLE_ADMIN) 1 else 2 }
                if (sorted.isNotEmpty()) item { MemberGroup(com.hengxin.aioa.proto.MentionGroups.MEMBERS, sorted, myRole, act, group, api, presence, now) }
                if (members.isEmpty() && !loading) item { GiNote(if (q.isBlank()) "还没有成员" else "没找到 \"$q\"") }
                if (next != null || loading) item { GiNote("正在加载...") }
            }
            if (manage && !dm) item {
                GiSection("邀请") {
                    KitRow("邀请链接", "生成一条链接发给对方, 注册或登录后进群", lead = { GlassGlyph("user-plus") }, onClick = doInvite,
                        end = { Icon("link", Aioa.colors.textSecondary, 16.dp) })
                }
            }
        }
    }
    invite?.let { InviteDialog(it, meta?.title ?: group) { invite = null } }
    chatWith?.let { b -> AgentChatSheet(b, b.name, null) { chatWith = null } }
    pollWith?.let { n -> AgentChatSheet(null, n, null, poll = ctxRoom?.polls?.firstOrNull { it.name == n }) { pollWith = null } }
}

/** 移出群确认 (#139): 说清楚移出后的后果。 */
@Composable
fun KickDialog(name: String, close: () -> Unit, run: () -> Unit) {
    KitConfirm(true, "移出 $name?", { run() }, close, action = "移出", description = "对方收不到这个群的消息, 要重新邀请才能回来; 已发的消息保留。", danger = true)
}

@Composable
private fun MemberGroup(title: String, list: List<RoomMember>, myRole: String, act: (suspend () -> Result<Unit>) -> Unit, group: String, api: RoomApi, presence: MemberPresence, now: Long) {
    GiSection(title, list.size) {
        list.forEachIndexed { i, m ->
            MemberRow(m, myRole, i > 0, presence.isOnline(m.id), presence.label(m.id, now), onRole = { role -> act { api.setRole(group, m.id, role) } }, onKick = { act { api.remove(group, m.id) } })
        }
    }
}

@Composable
private fun MemberRow(m: RoomMember, myRole: String, divider: Boolean, live: Boolean, seen: String?, onRole: (String) -> Unit, onKick: () -> Unit) {
    val c = Aioa.colors
    val pal = hxPalette()
    var menu by remember { mutableStateOf(false) }
    var kick by remember { mutableStateOf(false) }
    val isMe = m.id == Me.uid
    // 群主能改身份和踢任何人; 管理员只能踢普通成员
    val canRole = myRole == ROLE_OWNER && m.role != ROLE_OWNER
    val canKick = !isMe && (canRole || (myRole == ROLE_ADMIN && m.role == ROLE_MEMBER))
    // 在线的头像带绿点, 不在线的行尾写最近在线 (#130); 在线只看 online 帧 (#139)
    val online = isMe || live
    Box {
        KitRow(
            // 副标题带入群日期 (#130), 群主没有
            if (isMe) "${m.display} (我)" else m.display, "@${m.name}" + (joinedDay(m.joined)?.let { " · $it 入群" } ?: ""),
            status = if (online) "" else seen.orEmpty(),
            lead = {
                Box {
                    PersonFace(m.id, m.display, FACE.dp, avatar = m.avatar)
                    if (online) Box(Modifier.align(Alignment.BottomEnd)) { LiveDot(c.success, 6.dp) }
                }
            },
            end = { if (m.role != ROLE_MEMBER) SoftTag(roleLabel(m.role), if (m.role == ROLE_OWNER) c.warning else pal.chart2) },
            onClick = { if (canRole || canKick) menu = true },
        )
        val next = if (m.role == ROLE_ADMIN) ROLE_MEMBER else ROLE_ADMIN
        KitMenu(menu, { menu = false }, listOf(
            KitMenuItem(if (next == ROLE_ADMIN) "设为管理员" else "取消管理员", hidden = !canRole) { onRole(next) },
            KitMenuItem("移出群", danger = true, hidden = !canKick) { kick = true },
        ), alignEnd = true)
    }
    if (kick) KickDialog(m.display, { kick = false }, onKick)
}

/** 邀请链接行的图标: 玻璃图标块画 user-plus。 */
@Composable
private fun InviteGlyph() = GlassGlyph("user-plus", Aioa.colors.textSecondary, INVITE_GLYPH.dp)

private const val INVITE_GLYPH = 36

/** 邀请链接: 分享或复制。 */
@Composable
fun InviteDialog(inv: RoomInvite, title: String, close: () -> Unit) {
    val context = LocalContext.current
    val copy = rememberKitCopy()
    val c = Aioa.colors
    AlertDialog(
        onDismissRequest = close,
        title = { Text("邀请链接") },
        text = {
            Column {
                Text("发给要邀请的人: 浏览器打开能拉起 App, 没装的按页面提示下载后用邀请码注册。${expiry(inv.expires, inv.maxUses)}", color = c.textSecondary)
                SelectionContainer(Modifier.padding(top = 8.dp)) { Text(inv.link) }
            }
        },
        confirmButton = {
            TextButton({
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "邀请你加入群 \"$title\": ${inv.link}")
                context.startActivity(Intent.createChooser(send, "分享邀请").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                close()
            }) { Text("分享") }
        },
        dismissButton = { TextButton({ copy(inv.link); close() }) { Text("复制链接") } },
    )
}

private fun expiry(ts: Long, uses: Int): String = (if (ts <= 0) "" else " ${SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(ts))} 前有效") +
    (if (uses > 0) ", 最多 $uses 人使用。" else if (ts > 0) "。" else "")
