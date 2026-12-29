package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.proto.CaRawLogs
import com.hengxin.aioa.ui.hxoa.HxoaGrantText
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitNameDialog
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitLoading
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.kitToast
import com.hengxin.aioa.kit.ChatAction
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.aioa.kit.ChatRoom
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.DockedAgent
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Text
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import com.hengxin.hxui.chartPalette
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch

// 一个账号的对话 (#187, 对照 Web Conversation.tsx): 聊天对话 (kind main) 与项目对话, 消息每次都读云端实时会话。
// 页面开着用直连事件流逐字显示 (别处发起的回复也拼); 完成情况以云端回调写回的 runs 为准, 直连不可用才按 3 秒取 reply。
// 运行中照样能发 (插话), 等待以最新一条为准; 输入框空时才是停止键。后台提醒是接入级开关: 开了服务端才把回复推到插件群
// 界面是组件库整页聊天 ChatRoom (#230), 云端消息与直连事件经 CaRoom.kt 对齐进 ChatRoomState
// 一条消息落定后多久重取一次 (节流, 连着来的只取一次)
private const val RELOAD_THROTTLE_MS = 1_500L
// 逐字最后一帧后重取还没见到这条回复时, 隔多久再取一次
private const val DONE_RETRY_MS = 3_000L
// 会话列表 (含每个会话是否在工作) 页面开着且在前台时多久重取一次; 忙闲另由事件流实时给
private const val PROJECTS_REFRESH_MS = 60_000L
// 兜底重取: 每次都打 Hub 再打上游
private const val SAFETY_LIVE_MS = 120_000L
private const val SAFETY_OFF_MS = 30_000L
private const val ME_ID = "me"
private const val WORKING_TEXT = "正在工作中…"

private data class Waiting(val messageId: String, val since: Long)
private const val HTTP_NOT_FOUND = 404

private data class Streaming(val messageId: String, val text: String, val tools: List<CaLiveTool>?)

/** 对话页要的外部状态与回调, 由看板传入。 */
internal class ChatHost(
    val api: CloudAgentApi, val gateway: String, val quota: CaQuotaEntry?, val runs: List<CaRun>, val live: CaLive?,
    val events: SharedFlow<CaEvent>, val stream: StreamState, val notify: Boolean?,
    // 从跳转目标或进行中列表点进来的会话: 打开账号时不再自动改选正在工作的那个
    val keep: Boolean = false,
    val visible: Boolean = true,
    // 嵌在接入窗口里 (#654): 不画页头与会话条, 账号与状态由接入窗口的账号条画
    val embedded: Boolean = false,
    val onNotify: (Boolean) -> Unit, val onBack: () -> Unit, val onInfo: () -> Unit, val onSent: () -> Unit, val onSettled: () -> Unit,
)

@Composable
internal fun CloudAgentChat(h: ChatHost, account: CaAccount, session: String?, onSession: (String) -> Unit, modifier: Modifier = Modifier, focusAt: Long? = null) {
    val scope = rememberCoroutineScope()
    val api = h.api
    val toast = { t: String -> kitToast(t) }
    val c = Aioa.colors
    var projects by remember { mutableStateOf<List<CaProject>?>(null) }
    var list by remember { mutableStateOf<List<CaMessage>?>(null) }
    // 往上翻的更早几页 (滚到顶按上游游标取一页); olderBusy 去重连着来的 onReachTop
    var older by remember { mutableStateOf(CaOlder()) }
    var olderBusy by remember { mutableStateOf(false) }
    // 看对话 (#2120 一): 从回合卡进来定位到这一回合送进的那句, 只定一次; 翻页数封顶 MsgCards.TURN_FOCUS_PAGES
    var focusDone by remember(focusAt) { mutableStateOf(focusAt == null) }
    var focusPages by remember(focusAt) { mutableStateOf(0) }
    var loadErr by remember { mutableStateOf("") }
    var wait by remember { mutableStateOf<Waiting?>(null) }
    var live by remember { mutableStateOf<Streaming?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var linking by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    var rawOpen by remember { mutableStateOf(false) }
    var projErr by remember { mutableStateOf("") }
    var rotating by remember { mutableStateOf(false) }
    // 刚点了停止: 先当空闲 (云端状态要一会儿才变), 下一轮会话列表刷新或有新动静时恢复
    var quiet by remember { mutableStateOf(false) }
    var reloading by remember { mutableStateOf<Job?>(null) }
    // 节流期间又来新的落定: 这一轮取完再取一次, 不漏后到的那条
    var again by remember { mutableStateOf(false) }
    // 收尾了 (落定 / 逐字最后一帧) 等重取后收起临时气泡的那几条
    var settling by remember { mutableStateOf(emptySet<String>()) }
    val accountKey = "${h.gateway}|${account.id}"
    val chatKey = "$accountKey|${session.orEmpty()}"
    val curAccount by rememberUpdatedState(accountKey)
    val curChat by rememberUpdatedState(chatKey)
    val runs by rememberUpdatedState(h.runs)
    val target = session?.let { CaChat(h.gateway, account.id, it) }
    val me = Who(ME_ID, Me.label, WhoKind.Me, c.accent)
    val agent = Who(account.id, account.label, WhoKind.Agent, chartPalette().of(avatarIndex(account.id)), role = "Agent")
    // 聊天状态 (含草稿) 跟着账号: 换会话不丢草稿
    val room = remember(accountKey) { ChatRoomState(me) { hhmm(System.currentTimeMillis()) } }
    val ca = remember(room) { CaRoom(room) }
    val conns = rememberHxoaConns()
    val notify = rememberNotify(h)

    suspend fun loadProjects(): List<CaProject>? {
        val forKey = accountKey
        val l = try {
            api.projects(h.gateway, account.id)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (forKey == curAccount) projErr = e.message ?: "会话列表取不到"
            null
        }
        // 换账号后旧账号的列表晚到就丢掉, 不能拿它的会话 id 去取新账号的消息
        if (forKey != curAccount) return null
        if (l == null) {
            if (projects == null) projects = emptyList()
            return emptyList()
        }
        projErr = ""
        projects = l
        return l
    }
    suspend fun fetchPage(): List<CaMessage>? {
        val t = target ?: return null
        val at = chatKey
        return try {
            val page = api.page(t)
            val server = page.messages
            if (curChat != at) return null
            loadErr = ""
            list = keepShown(list.orEmpty(), server)
            older = seenLatest(older, page)
            server
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (curChat == at) loadErr = e.message ?: "加载失败"
            if (list == null) list = emptyList()
            null
        }
    }
    // 事件, 兜底, 落定, 发送等都从这里重取: 同一会话合流, 一阵事件也只取一两次
    val gate = remember(chatKey) { CaLoadGate<List<CaMessage>?>(RELOAD_THROTTLE_MS) }
    suspend fun load(): List<CaMessage>? = gate.run { fetchPage() }
    suspend fun finish(fail: String? = null) {
        wait = null
        live = null
        fail?.let { failed = it }
        load()
        h.onSettled()
        CaQuotaQueue.invalidate(h.gateway, account.id)
    }

    LaunchedEffect(accountKey) {
        projects = null
        val l = loadProjects() ?: return@LaunchedEffect
        // 正在工作且最新的优先, 其次上次看的, 再次最近更新的; 指定了会话 (跳转目标) 且还在就不动
        if (!(h.keep && session != null && l.any { it.id == session })) sessionFor(accountKey, curAccount, l, session)?.let(onSession)
    }
    // 会话的工作状态会变: 开着且在前台时定时重取, 退到后台不打
    LaunchedEffect(accountKey, h.visible) {
        if (!h.visible) return@LaunchedEffect
        while (true) {
            delay(PROJECTS_REFRESH_MS)
            loadProjects()
        }
    }
    // 请云端盯当前会话的实时动态 (思考 / 调用工具), 动态从事件流快照回来; 旧版云端没有这个接口, 忽略
    LaunchedEffect(chatKey) {
        val s = session ?: return@LaunchedEffect
        runCatching { api.watch(h.gateway, account.id, s) }
    }
    // 换会话: 清掉旧的; 这个会话有还在回复的 (云端回调没到) 就接着等
    LaunchedEffect(chatKey) {
        list = null
        older = CaOlder()
        olderBusy = false
        ca.reset()
        live = null
        failed = null
        wait = runs.firstOrNull { it.status == RUN_RUNNING && it.accountId == account.id && it.projectId == session }?.let { Waiting(it.messageId, it.at) }
        load()
    }
    // 完成情况: 云端回调写回 runs, 看到落定就结束等待; 出错 / 中断 / 超时在对话底部标出来
    LaunchedEffect(h.runs, wait) {
        val w = wait ?: return@LaunchedEffect
        val r = h.runs.firstOrNull { it.messageId == w.messageId } ?: return@LaunchedEffect
        if (r.status != RUN_RUNNING) finish(if (r.status == "done") null else (RUN_TEXT[r.status] ?: r.status) + (r.error?.let { ": $it" } ?: ""))
    }
    LaunchedEffect(quiet) {
        if (!quiet) return@LaunchedEffect
        delay(PROJECTS_REFRESH_MS)
        quiet = false
    }
    // 直连事件流: 本账号当前会话的逐字拼进临时气泡 (不管是不是本端发起的), 落定按节流重取; 忙闲由看板并进 h.live
    // 一条落定 (message 事件, 或逐字的最后一帧: 别处发起的回复没有 message 事件): 节流重取, 之后收起这条的临时气泡
    // 节流窗口里先后收尾的几条都记下, 取完一并收起; 列表里还没有这条就稍后再取一次, 之后不管有没有都收起 (以列表为准)
    val settle by rememberUpdatedState<(String) -> Unit> { messageId ->
        settling = settling + messageId
        if (reloading?.isActive == true) again = true
        else reloading = scope.launch {
            do {
                again = false
                delay(RELOAD_THROTTLE_MS)
            } while (again)
            val l = load()
            val w = wait
            if (w != null && l != null && settled(l, w.messageId)) finish()
            else {
                val s = live
                if (s != null && s.messageId in settling && (l == null || !landed(l, s.messageId, s.text))) {
                    delay(DONE_RETRY_MS)
                    load()
                }
                live?.takeIf { it.messageId in settling }?.let { s -> list = list?.let { withLive(it, s.messageId, s.text) }; live = null }
            }
            settling = emptySet()
        }
    }
    val onEvt by rememberUpdatedState<(CaEvent) -> Unit> { ev ->
        val e = ev.takeIf { it.isFor(account) }
        if (e != null) when (e) {
            is CaEvent.Delta -> if (inSession(e.projectId, session)) {
                quiet = false
                live = live?.takeIf { it.messageId == e.messageId }?.let { s -> Streaming(s.messageId, appendDelta(s.text, e.text), e.tools ?: s.tools) } ?: Streaming(e.messageId, e.text, e.tools)
                if (e.done) settle(e.messageId)
            }
            is CaEvent.Done -> if (inSession(e.projectId, session)) settle(e.messageId)
            is CaEvent.Activity, is CaEvent.Busy -> Unit
        }
    }
    LaunchedEffect(h.events) { h.events.collect { onEvt(it) } }
    // 兜底: 开着就定时重取 (事件流断了或上游漏发也能跟上), 回到前台立即重取
    LaunchedEffect(chatKey, h.visible, h.stream == StreamState.Live) {
        if (!h.visible || target == null) return@LaunchedEffect
        if (list != null) load()
        while (true) {
            delay(if (h.stream == StreamState.Live) SAFETY_LIVE_MS else SAFETY_OFF_MS)
            val l = load()
            val w = wait
            if (w != null && l != null && settled(l, w.messageId)) finish()
        }
    }
    // 直连不可用时的兜底: 每 3 秒按 messageId 取一次回复
    LaunchedEffect(wait, h.stream, chatKey) {
        val w = wait ?: return@LaunchedEffect
        val t = target ?: return@LaunchedEffect
        if (h.stream == StreamState.Live) return@LaunchedEffect
        while (wait == w) {
            delay(CA_POLL_MS)
            if (System.currentTimeMillis() - w.since > CA_WAIT_MAX_MS) { finish(RUN_TEXT["timeout"]); break }
            // 单次失败不打断, 回调与下一轮兜底
            val r = runCatching { api.reply(t, w.messageId) }.getOrNull() ?: continue
            if (!r.pending) { finish(); break }
        }
    }

    // 滚到顶: 按上游游标取更早一页, prepend 到前面 (列表倒排按 id 定位, 位置不跳); 旧云端没有游标就只有最新一页
    fun loadOlder() {
        val t = target ?: return
        val o = older
        if (olderBusy || !o.canLoad()) return
        olderBusy = true
        val at = chatKey
        scope.launch {
            try {
                val page = api.page(t, o.next)
                if (curChat == at) older = addOlder(older, page)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // 这次没取到, 下次翻到顶再试
            } finally {
                if (curChat == at) olderBusy = false
            }
            // 翻到的一页太短时列表还停在 "近顶", onReachTop 不会再来: 不够一屏就接着取
            if (curChat == at && older.canLoad() && withOlder(older.items, list.orEmpty()).size < CA_HISTORY) loadOlder()
        }
    }

    // 发出 (引用已由 CaHandler 拼成引文前缀); 返回 false 时气泡挂重发, 没选会话发不了
    suspend fun post(body: String): Boolean {
        val t = target ?: return false.also { toast("先选一个会话") }
        failed = null
        quiet = false
        return try {
            // 运行中插话: 等待换成最新这条, 早先那条被取代 (Hark 可能把插话并进同一条回复, 不能让旧的挂到超时)
            api.send(t, body).messageId?.let { wait = Waiting(it, System.currentTimeMillis()) }
            h.onSent()
            CaQuotaQueue.invalidate(h.gateway, account.id)
            load()
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (isForbidden(e.message)) loadErr = e.message.orEmpty() else toast(e.message ?: "发送失败")
            false
        }
    }

    // 停止: 立即结束本地等待并去掉 "工作中", 再请云端停; 云端不支持或失败只停本地。之后立即重取消息与会话状态
    fun stop() {
        val t = target ?: return
        wait = null
        live = null
        quiet = true
        scope.launch {
            val r = runCatching { api.stop(t) }.getOrNull()
            toast(if (r?.ok == true) "已停止" else if (r?.unsupported == true) "云端还不支持停止, 只停了本地等待" else "没能让云端停下, 只停了本地等待")
            load()
            loadProjects()
            h.onSettled()
        }
    }

    fun rotate() {
        rotating = true
        scope.launch {
            toast(rotateIp(api, h.gateway, account.id).second)
            rotating = false
            loadErr = ""
            projErr = ""
            loadProjects()
            load()
        }
    }
    suspend fun remove(p: CaProject) {
        try {
            api.deleteProject(h.gateway, account.id, p.id)
        } catch (e: CloudAgentApi.CaError) {
            throw IllegalStateException(if (e.code == HTTP_NOT_FOUND) "云端还不支持删除, 需要先把云端更新到新版" else friendly(e.message))
        }
        val left = projects.orEmpty().filter { it.id != p.id }
        projects = left
        if (p.id == session) sessionFor(accountKey, curAccount, left, null)?.let(onSession)
    }

    val cur = projects?.firstOrNull { it.id == session }
    // 别处发起的回复也算: 直连在线时以实时动态 (快照 / activity / typing / status) 为准, 否则看会话状态; 刚停止的先当空闲
    val liveHere = h.live?.takeIf { h.stream == StreamState.Live && (it.sessionId == null || it.sessionId == session) }
    val remoteBusy = liveHere?.busy ?: (cur?.working() == true || (h.live?.busy == true && projects?.none { it.status != null } != false))
    val busyHere = !quiet && (wait != null || live != null || remoteBusy)
    // 别处发起的回复上游不发落定事件: 这个会话从忙变闲, 或会话列表里的最近活动时间后移, 就重取一次
    val mark = SettleMark(chatKey, remoteBusy, cur?.activityAt ?: 0L)
    val lastMark = remember { arrayOfNulls<SettleMark>(1) }
    LaunchedEffect(mark) {
        val was = lastMark[0]
        lastMark[0] = mark
        if (settledSince(was, mark)) scope.launch {
            delay(RELOAD_THROTTLE_MS)
            val l = load()
            val w = wait
            if (w != null && l != null && settled(l, w.messageId)) finish()
        }
    }
    val liveText = liveHere?.text ?: h.live?.text ?: account.activity
    val forbidden = isForbidden(loadErr) || isForbidden(projErr)
    val working = if (busyHere) CaWorking(live?.messageId ?: WORKING_ID, live?.text.orEmpty(), live?.tools) else null
    LaunchedEffect(list, older.items, older.more, working, failed, agent) {
        val rows = withOlder(older.items, list.orEmpty())
        ca.sync(rows, working, failed, me, agent, System.currentTimeMillis(), noOlder = older.more == false)
        val at = focusAt
        if (!focusDone && at != null && list != null && rows.isNotEmpty()) {
            when (val f = com.hengxin.aioa.proto.MsgCards.turnFocus(rows.map { Triple(it.id, it.at, it.mine) }, at, older.canLoad())) {
                is com.hengxin.aioa.proto.TurnFocus.Row -> { focusDone = true; room.focus(ca.shownId(f.id)) }
                com.hengxin.aioa.proto.TurnFocus.Older -> if (focusPages < com.hengxin.aioa.proto.MsgCards.TURN_FOCUS_PAGES) { if (!olderBusy) { focusPages++; loadOlder() } } else focusDone = true
                com.hengxin.aioa.proto.TurnFocus.None -> focusDone = true
            }
        }
    }
    SideEffect {
        room.subtitle = if (busyHere) liveText ?: WORKING_TEXT else headline(h.stream, h.quota?.q, account)
        room.live = busyHere
        room.running = busyHere && session != null
        // 嵌在群里的临时对话 (#661) 写发送者名字, 免得和群里的 Agent 认混; 自己的页里头上已有账号名
        room.names = h.embedded
        room.hint = if (session == null) "先选一个会话" else if (busyHere) "运行中, 发送会插话给 Agent" else "发给 ${account.label}"
        room.docked = listOf(DockedAgent(agent, busyHere, if (busyHere) liveText ?: WORKING_TEXT else cur?.titleText().orEmpty()))
    }
    // + 只放发内容的入口 (#506); 会话, 账号, 提醒这类在页头 ⋯, 同 Web cloudagent 页头
    val tray = listOf(ChatAction("file", "文件") { toast(NO_UPLOAD) })
    val handler = CaHandler(ca, { b -> post(b) }, { stop() }, h.onInfo, h.onBack, tray, { menuOpen = true }) { loadOlder() }
    ChatRoom(
        room, handler, account.label, modifier = modifier.imePadding(), header = !h.embedded,
        banner = {
            if (!h.embedded) SessionBar(projects, session) { if (projects != null) picking = true }
            if (forbidden) ForbiddenNotice(rotating, ::rotate, { loadErr = ""; projErr = ""; scope.launch { loadProjects(); load() } }, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
        },
        empty = {
            val center = Modifier.align(Alignment.Center).padding(24.dp)
            when {
                forbidden -> Unit
                session == null && projects == null -> KitLoading(center)
                session == null && projErr.isNotEmpty() -> KitError(projErr, center, title = "会话列表取不到", onRetry = { projErr = ""; scope.launch { loadProjects() } })
                session == null -> KitQuiet("这个账号还没有会话, 点 + 新建一个项目对话", center, icon = "message-square")
                list == null -> KitLoading(center)
                loadErr.isNotEmpty() -> KitError(friendly(loadErr), center, title = "消息取不到", onRetry = { scope.launch { load() } })
                else -> KitQuiet("这个会话还没有消息", center, icon = "message-square")
            }
        },
    )
    if (menuOpen) ActionSheet(
        account.label,
        listOfNotNull(
            SheetAction("message-square-plus", "新建对话") { menuOpen = false; creating = true },
            SheetAction("layers", "会话") { menuOpen = false; if (projects != null) picking = true },
            SheetAction("user", "账号信息") { menuOpen = false; h.onInfo() },
            if (target != null) SheetAction("file-code", CaRawLogs.TITLE) { menuOpen = false; rawOpen = true } else null,
            if (conns.isNotEmpty()) SheetAction("folder", HxoaGrantText.BUTTON) { menuOpen = false; linking = true } else null,
            SheetAction(if (notify.on) "bell" else "bell-off", if (notify.on) "提醒已开" else "提醒已关") { menuOpen = false; notify.toggle() },
        ),
        { menuOpen = false },
    )
    if (linking) HxoaSheet(h.gateway, account.id, account.label, { linking = false }) { p ->
        room.draft = if (room.draft.isBlank()) p else "${room.draft}\n\n$p"
        linking = false
    }
    if (rawOpen) target?.let { CaRawSheet(api, it) { rawOpen = false } }
    if (picking) projects?.let { l ->
        SessionSheet(l, session, liveText, { id -> if (id != session) onSession(id) }, { p -> remove(p) }, { creating = true }) { picking = false }
    }
    KitNameDialog(creating, "新建项目对话", { title ->
        val p = api.newProject(h.gateway, account.id, title)
        loadProjects()
        if (p.id.isNotEmpty()) onSession(p.id)
    }, { creating = false }, placeholder = "项目名称")
}
