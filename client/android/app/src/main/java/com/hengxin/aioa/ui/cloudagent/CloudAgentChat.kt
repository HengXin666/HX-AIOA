package com.hengxin.aioa.ui.cloudagent

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 一个账号的对话 (#187, 对照 Web Conversation.tsx): 聊天对话 (kind main) 与项目对话, 消息每次都读云端实时会话。
// 页面开着用直连事件流逐字显示; 完成情况以云端回调写回的 runs 为准, 直连不可用才按 3 秒取 reply。
// 后台提醒是接入级开关: 开了服务端才把回复推到插件群 (App 关着也能收到)
private const val LOCAL = "local-"
private const val WORKING_ID = "working"
private const val PREFS = "cloud-agent"
private const val KEY_WATCH = "watch"

private data class Waiting(val messageId: String, val since: Long)
private data class Streaming(val messageId: String, val text: String, val tools: List<CaLiveTool>?)

/** 对话页要的外部状态与回调, 由看板传入。 */
internal class ChatHost(
    val api: CloudAgentApi, val gateway: String, val quota: CaQuotaEntry?, val runs: List<CaRun>, val live: CaLive?,
    val evt: CaEvent?, val stream: StreamState, val notify: Boolean?,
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
    var draft by remember { mutableStateOf("") }
    var wait by remember { mutableStateOf<Waiting?>(null) }
    var live by remember { mutableStateOf<Streaming?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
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
            toast(e.message ?: "会话列表取不到")
            emptyList()
        }
        // 换账号后旧账号的列表晚到就丢掉, 不能拿它的会话 id 去取新账号的消息
        if (forKey != curAccount) return null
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
        sessionFor(accountKey, curAccount, l, session)?.let(onSession)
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
    // 直连事件流: 本账号的逐字拼进临时气泡, 一条落定就重取
    LaunchedEffect(h.evt) {
        val e = h.evt?.takeIf { it.isFor(account) } ?: return@LaunchedEffect
        when (e) {
            is CaEvent.Delta -> if (wait != null) live = live?.takeIf { it.messageId == e.messageId }?.let { s -> Streaming(s.messageId, appendDelta(s.text, e.text), e.tools ?: s.tools) } ?: Streaming(e.messageId, e.text, e.tools)
            is CaEvent.Done -> {
                val l = load()
                val w = wait
                if (w != null && l != null && settled(l, w.messageId)) finish()
            }
            is CaEvent.Activity -> Unit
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

    fun send() {
        val body = draft.trim()
        val t = target ?: return
        if (body.isEmpty() || wait != null) return
        draft = ""
        failed = null
        val mine = CaMessage("$LOCAL${System.currentTimeMillis()}", true, body, emptyList(), System.currentTimeMillis())
        local = local + mine
        scope.launch {
            runCatching { api.send(t, body) }.onSuccess { r ->
                r.messageId?.let { wait = Waiting(it, System.currentTimeMillis()) }
                h.onSent()
                load()
            }.onFailure { e ->
                local = local.filter { it.id != mine.id }
                draft = body
                toast(e.message ?: "发送失败")
            }
        }
    }

    val c = Aioa.colors
    val shown = mergeLocal(list.orEmpty(), local)
    val working = wait?.let {
        val blocks = buildList<CaBlock> {
            add(CaBlock.Status("working", h.live?.text ?: account.activity ?: "正在工作中…"))
            live?.tools?.forEach { t -> add(CaBlock.Tool(t.name, t.status, t.summary)) }
            live?.text?.takeIf { s -> s.isNotEmpty() }?.let { s -> add(CaBlock.Md(s)) }
        }
        CaMessage(live?.messageId ?: WORKING_ID, false, live?.text.orEmpty(), blocks, System.currentTimeMillis())
    }
    val view = working?.let { w -> shown.filter { it.id != w.id } + w } ?: shown
    Column(modifier.fillMaxSize().background(c.background).imePadding()) {
        ChatHeader(h, account, wait != null, onNew = { creating = true })
        SessionChips(projects, session) { id -> if (id != session) onSession(id) }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val center = Modifier.align(Alignment.Center).padding(24.dp)
            when {
                session == null -> Text(if (projects == null) "加载会话中" else "这个账号还没有会话, 点右上角 + 新建一个项目对话", c.textSecondary, 13, center, maxLines = 3)
                list == null -> Text("加载中", c.textSecondary, 13, center)
                loadErr.isNotEmpty() && view.isEmpty() -> Column(center, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("消息取不到: $loadErr", c.danger, 13, maxLines = 3)
                    HxButton("重试", { scope.launch { load() } }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
                }
                view.isEmpty() -> Text("这个会话还没有消息", c.textSecondary, 13, center)
                else -> MessageList(view, failed)
            }
        }
        Column(Modifier.fillMaxWidth().background(c.surface).padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedTextField(draft, { draft = it }, Modifier.fillMaxWidth(), placeholder = { Text(if (session == null) "先选一个会话" else if (wait != null) "等回复中" else "发给 ${account.name.ifEmpty { account.label }}", c.textSecondary, 14) }, maxLines = 6)
            Row(verticalAlignment = Alignment.CenterVertically) {
                HxoaLinkButton(account.name.ifEmpty { account.label }) { p -> draft = if (draft.isBlank()) p else "$draft\n\n$p" }
                Box(Modifier.weight(1f))
                NotifySwitch(h)
                if (wait != null) HxButton("不等了", { wait = null; live = null }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
                HxButton("发送", ::send, size = HxButtonSize.Sm, icon = "send", enabled = draft.isNotBlank() && wait == null && session != null)
            }
        }
    }
    if (creating) TextAsk("新建项目对话", placeholder = "项目名称", onSubmit = { title ->
        val p = runCatching { api.newProject(h.gateway, account.id, title) }.onFailure { toast(it.message ?: "新建失败") }.getOrThrow()
        loadProjects()
        if (p.id.isNotEmpty()) onSession(p.id)
    }, onClose = { creating = false })
}

@Composable
private fun ChatHeader(h: ChatHost, account: CaAccount, waiting: Boolean, onNew: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().background(c.surface).padding(4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        HeadIcon("chevron-left", h.onBack)
        Box(Modifier.clip(CircleShape).pressable(h.onInfo)) { AccountAvatar(account.id, 32.dp, if (waiting) AvatarMood.Working else AvatarMood.Idle) }
        Column(Modifier.weight(1f).padding(start = 6.dp).pressable(h.onInfo)) {
            Text(account.label, c.text, 15, weight = FontWeight.SemiBold)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val (tag, tone) = when (h.stream) {
                    StreamState.Live -> "实时" to c.success
                    StreamState.Connecting -> "连接中" to c.textSecondary
                    StreamState.Off -> "回调" to c.textSecondary
                }
                SoftTag(tag, tone)
                QuotaTag(h.quota?.q)
                if (account.name.isNotEmpty() && account.name != account.email) Text(account.name, c.textSecondary, 12)
            }
        }
        HeadIcon("plus", onNew)
        HeadIcon("ellipsis", h.onInfo)
    }
}

@Composable
private fun HeadIcon(icon: String, onClick: () -> Unit) {
    Box(Modifier.size(40.dp).clip(CircleShape).pressable(onClick), contentAlignment = Alignment.Center) { Icon(icon, Aioa.colors.text, 20.dp) }
}

@Composable
private fun QuotaTag(q: CaQuotaAccount?) {
    val c = Aioa.colors
    if (q?.error != null) return SoftTag("额度出错", c.danger)
    val left = remainingOf(q) ?: return
    SoftTag("剩 $left%", if (left <= 10) c.danger else if (left <= 30) c.warning else c.success)
}

@Composable
private fun SessionChips(projects: List<CaProject>?, session: String?, onPick: (String) -> Unit) {
    val c = Aioa.colors
    val l = projects ?: return
    if (l.isEmpty()) return
    val mains = l.filter { it.kind == MAIN_KIND }
    val others = l.filter { it.kind != MAIN_KIND }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        mains.forEach { p -> Chip(p.title.ifEmpty { "聊天对话" }, p.id == session) { onPick(p.id) } }
        if (others.isNotEmpty()) Text("项目对话", c.textSecondary, 11, Modifier.padding(start = 6.dp))
        others.forEach { p -> Chip(p.title.ifEmpty { p.id }, p.id == session) { onPick(p.id) } }
    }
}

@Composable
private fun MessageList(view: List<CaMessage>, failed: String?) {
    val state = rememberLazyListState()
    val tail = view.lastOrNull()
    LaunchedEffect(view.size, tail?.text?.length, failed) { state.scrollToItem(view.size - 1 + if (failed != null) 1 else 0) }
    LazyColumn(Modifier.fillMaxSize(), state, contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        items(view, key = { it.id }) { Bubble(it) }
        if (failed != null) item {
            Text("回复没有完成, $failed", Aioa.colors.danger, 13, Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Aioa.colors.danger.copy(alpha = 0.1f)).padding(10.dp), maxLines = 4)
        }
    }
}

@Composable
private fun NotifySwitch(h: ChatHost) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val prefs = remember { context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE) }
    var on by remember { mutableStateOf(h.notify ?: prefs.getBoolean(KEY_WATCH, false)) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(h.notify) { h.notify?.let { on = it } }
    Text("后台提醒", Aioa.colors.textSecondary, 12)
    FlatSwitch(on, enabled = !busy) { v ->
        if (busy || v == on) return@FlatSwitch
        val prev = on
        on = v
        busy = true
        scope.launch {
            runCatching { h.api.setNotify(h.gateway, v) }.onSuccess {
                prefs.edit().putBoolean(KEY_WATCH, v).apply()
                h.onNotify(v)
            }.onFailure { e ->
                on = prev
                Toast.makeText(context, e.message ?: "切换失败", Toast.LENGTH_SHORT).show()
            }
            busy = false
        }
    }
}
