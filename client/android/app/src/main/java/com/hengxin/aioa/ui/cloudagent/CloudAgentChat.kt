package com.hengxin.aioa.ui.cloudagent

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ComposerBar
import com.hengxin.aioa.ui.chat.ComposerState
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 一个账号的对话 (#187, 对照 Web Conversation.tsx): 聊天对话 (kind main) 与项目对话, 消息每次都读云端实时会话。
// 页面开着用直连事件流逐字显示 (别处发起的回复也拼); 完成情况以云端回调写回的 runs 为准, 直连不可用才按 3 秒取 reply。
// 运行中照样能发 (插话), 等待以最新一条为准; 输入框空时才是停止键。后台提醒是接入级开关: 开了服务端才把回复推到插件群
// 消息列表与输入栏复用群聊的 (ChatThread / ComposerBar, 适配在 CaThread.kt), 交互与群聊一致
private const val LOCAL = "local-"
private const val WORKING_ID = "working"
// 一条消息落定后多久重取一次 (节流, 连着来的只取一次)
private const val RELOAD_THROTTLE_MS = 1_500L
// 会话列表 (含每个会话是否在工作) 页面开着时多久重取一次
private const val PROJECTS_REFRESH_MS = 20_000L

private data class Waiting(val messageId: String, val since: Long)
private const val HTTP_NOT_FOUND = 404

private data class Streaming(val messageId: String, val text: String, val tools: List<CaLiveTool>?)

/** 对话页要的外部状态与回调, 由看板传入。 */
internal class ChatHost(
    val api: CloudAgentApi, val gateway: String, val quota: CaQuotaEntry?, val runs: List<CaRun>, val live: CaLive?,
    val evt: CaEvent?, val stream: StreamState, val notify: Boolean?,
    // 从跳转目标或进行中列表点进来的会话: 打开账号时不再自动改选正在工作的那个
    val keep: Boolean = false,
    val onNotify: (Boolean) -> Unit, val onBack: () -> Unit, val onInfo: () -> Unit, val onSent: () -> Unit, val onSettled: () -> Unit,
)

@Composable
internal fun CloudAgentChat(h: ChatHost, account: CaAccount, session: String?, onSession: (String) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val api = h.api
    val toast = { t: String -> Toast.makeText(context, t, Toast.LENGTH_SHORT).show() }
    var projects by remember { mutableStateOf<List<CaProject>?>(null) }
    var list by remember { mutableStateOf<List<CaMessage>?>(null) }
    var loadErr by remember { mutableStateOf("") }
    var local by remember { mutableStateOf<List<CaMessage>>(emptyList()) }
    // 输入栏状态跟着账号: 换会话不丢草稿
    val composer = remember(h.gateway, account.id) { ComposerState() }
    var sendTick by remember { mutableStateOf(0) }
    var wait by remember { mutableStateOf<Waiting?>(null) }
    var live by remember { mutableStateOf<Streaming?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var projErr by remember { mutableStateOf("") }
    var rotating by remember { mutableStateOf(false) }
    // 刚点了停止: 先当空闲 (云端状态要一会儿才变), 下一轮会话列表刷新或有新动静时恢复
    var quiet by remember { mutableStateOf(false) }
    var reloading by remember { mutableStateOf<Job?>(null) }
    val accountKey = "${h.gateway}|${account.id}"
    val chatKey = "$accountKey|${session.orEmpty()}"
    val curAccount by rememberUpdatedState(accountKey)
    val curChat by rememberUpdatedState(chatKey)
    val runs by rememberUpdatedState(h.runs)
    val target = session?.let { CaChat(h.gateway, account.id, it) }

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
    suspend fun load(): List<CaMessage>? {
        val t = target ?: return null
        val at = chatKey
        return try {
            val server = api.messages(t)
            if (curChat != at) return null
            loadErr = ""
            list = server
            local = local.filter { m -> server.none { it.mine && it.text.trim() == m.text.trim() } }
            server
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (curChat == at) loadErr = e.message ?: "加载失败"
            if (list == null) list = emptyList()
            null
        }
    }
    suspend fun finish(fail: String? = null) {
        wait = null
        live = null
        fail?.let { failed = it }
        load()
        h.onSettled()
    }

    LaunchedEffect(accountKey) {
        projects = null
        val l = loadProjects() ?: return@LaunchedEffect
        // 正在工作且最新的优先, 其次上次看的, 再次最近更新的; 指定了会话 (跳转目标) 且还在就不动
        if (!(h.keep && session != null && l.any { it.id == session })) sessionFor(accountKey, curAccount, l, session)?.let(onSession)
        // 会话的工作状态会变: 开着时定时重取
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
        local = emptyList()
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
    LaunchedEffect(h.evt) {
        val e = h.evt?.takeIf { it.isFor(account) } ?: return@LaunchedEffect
        when (e) {
            is CaEvent.Delta -> if (inSession(e.projectId, session)) {
                quiet = false
                live = live?.takeIf { it.messageId == e.messageId }?.let { s -> Streaming(s.messageId, appendDelta(s.text, e.text), e.tools ?: s.tools) } ?: Streaming(e.messageId, e.text, e.tools)
            }
            is CaEvent.Done -> if (inSession(e.projectId, session) && reloading?.isActive != true) reloading = scope.launch {
                delay(RELOAD_THROTTLE_MS)
                val l = load()
                val w = wait
                if (w != null && l != null && settled(l, w.messageId)) finish()
                else if (live?.messageId == e.messageId) live = null
            }
            is CaEvent.Activity, is CaEvent.Busy -> Unit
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

    // 输入栏发出 (引用已拼成引文前缀); 没选会话发不了, 输入框不清空
    fun send(text: String): Boolean {
        val body = text.trim()
        val t = target ?: return false
        if (body.isEmpty()) return false
        failed = null
        sendTick++
        quiet = false
        val mine = CaMessage("$LOCAL${System.currentTimeMillis()}", true, body, emptyList(), System.currentTimeMillis())
        local = local + mine
        scope.launch {
            runCatching { api.send(t, body) }.onSuccess { r ->
                // 运行中插话: 等待换成最新这条, 早先那条被取代 (Hark 可能把插话并进同一条回复, 不能让旧的挂到超时)
                r.messageId?.let { wait = Waiting(it, System.currentTimeMillis()) }
                h.onSent()
                load()
            }.onFailure { e ->
                local = local.filter { it.id != mine.id }
                if (composer.text.isBlank()) composer.value = TextFieldValue(body, TextRange(body.length))
                if (isForbidden(e.message)) loadErr = e.message.orEmpty() else toast(e.message ?: "发送失败")
            }
        }
        return true
    }
    val sendNow = rememberUpdatedState { t: String -> send(t) }
    val host = remember(chatKey) { CaComposerHost { sendNow.value(it) } }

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

    val c = Aioa.colors
    val shown = list.orEmpty()
    // 本端刚发还没回来的: 云端那边已有同样正文的就不再显示
    val pend = local.filter { l -> shown.none { it.mine && it.text.trim() == l.text.trim() } }
    val cur = projects?.firstOrNull { it.id == session }
    // 别处发起的回复也算: 直连在线时以实时动态 (快照 / activity / typing / status) 为准, 否则看会话状态; 刚停止的先当空闲
    val liveHere = h.live?.takeIf { h.stream == StreamState.Live && (it.sessionId == null || it.sessionId == session) }
    val busyHere = !quiet && (wait != null || live != null || (liveHere?.busy ?: (cur?.working() == true || (h.live?.busy == true && projects?.none { it.status != null } != false))))
    val liveText = liveHere?.text ?: h.live?.text ?: account.activity
    val forbidden = isForbidden(loadErr) || isForbidden(projErr)
    val working = if (!busyHere) null else run {
        val blocks = buildList<CaBlock> {
            add(CaBlock.Status("working", liveText ?: "正在工作中…"))
            live?.tools?.forEach { t -> add(CaBlock.Tool(t.name, t.status, t.summary)) }
            live?.text?.takeIf { s -> s.isNotEmpty() }?.let { s -> add(CaBlock.Md(s)) }
        }
        CaMessage(live?.messageId ?: WORKING_ID, false, live?.text.orEmpty(), blocks, System.currentTimeMillis())
    }
    val view = working?.let { w -> shown.filter { it.id != w.id } + w } ?: shown
    Column(modifier.fillMaxSize().background(c.background).imePadding()) {
        ChatHeader(h, account, busyHere, onNew = { creating = true })
        SessionBar(projects, session) { if (projects != null) picking = true }
        if (forbidden) ForbiddenNotice(rotating, ::rotate, { loadErr = ""; projErr = ""; scope.launch { loadProjects(); load() } }, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val center = Modifier.align(Alignment.Center).padding(24.dp)
            when {
                forbidden -> Unit
                session == null -> Text(if (projects == null) "加载会话中" else if (projErr.isNotEmpty()) "会话列表取不到: $projErr" else "这个账号还没有会话, 点右上角 + 新建一个项目对话", c.textSecondary, 13, center, maxLines = 3)
                list == null -> Text("加载中", c.textSecondary, 13, center)
                loadErr.isNotEmpty() && view.isEmpty() -> Column(center, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("消息取不到: ${friendly(loadErr)}", c.danger, 13, maxLines = 3)
                    HxButton("重试", { scope.launch { load() } }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
                }
                view.isEmpty() && pend.isEmpty() -> Text("这个会话还没有消息", c.textSecondary, 13, center)
                else -> CaThread(
                    chatKey, view, pend, sendTick, account, working?.id, if (live?.text.isNullOrEmpty()) "工作中" else "输出中", host, h.onInfo, Modifier.fillMaxSize(),
                    footer = failed?.let { f -> { FailedNote(f) } },
                )
            }
        }
        // 云 Agent 特有的一行: 运行状态, 本机工作区, 后台提醒; 下面是群聊同款输入栏
        Row(Modifier.fillMaxWidth().background(c.sidebar).padding(start = 12.dp, end = 8.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (busyHere) Text(liveText ?: "正在工作中…", c.accent, 12, Modifier.weight(1f))
            else Box(Modifier.weight(1f))
            HxoaLinkButton(account.label) { p -> val t = if (composer.text.isBlank()) p else "${composer.text}\n\n$p"; composer.value = TextFieldValue(t, TextRange(t.length)) }
            NotifySwitch(h)
        }
        ComposerBar(
            host, composer, emptyList(), if (session == null) "先选一个会话" else if (busyHere) "运行中, 发送会插话给 Agent" else "发给 ${account.label}",
            listOf(
                "message-square-plus" to ("新建对话" to { creating = true }),
                "layers" to ("会话" to { if (projects != null) picking = true }),
                "user" to ("账号信息" to h.onInfo),
            ),
            noUpload = NO_UPLOAD,
            // 输入框有字是发送 (运行中也能发), 空着且在运行才是停止
            onStop = if (busyHere && session != null) ({ stop() }) else null,
        )
    }
    if (picking) projects?.let { l ->
        SessionSheet(l, session, liveText, { id -> if (id != session) onSession(id) }, { p -> remove(p) }, { creating = true }) { picking = false }
    }
    if (creating) TextAsk("新建项目对话", placeholder = "项目名称", onSubmit = { title ->
        val p = runCatching { api.newProject(h.gateway, account.id, title) }.onFailure { toast(it.message ?: "新建失败") }.getOrThrow()
        loadProjects()
        if (p.id.isNotEmpty()) onSession(p.id)
    }, onClose = { creating = false })
}

