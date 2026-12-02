// HX-UI: 无对应件。整页聊天: 插件只给数据 (ChatRoomState) 和动作 (ChatRoomHandler), 界面 (标题栏, 线程, 菜单, 输入栏, 驻留 Agent) 全由这里画。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

private const val TOAST_MS = 1400L

/**
 * 一个会话的全部状态。插件 (群聊, 云 Agent, 邮件助手...) 持有它, 往里追加 / 更新消息、推 Agent 阶段;
 * 界面读它。消息按时间正序。draft / replyTo / menuFor / dockPick 一般由界面自己改, 公开是为了插件能预填草稿或演示脚本能驱动。
 */
@Stable
class ChatRoomState(val me: Who, private val clock: () -> String = { "" }) {
    val messages = mutableStateListOf<ChatMsg>()
    /** 消息 id -> 这条 Agent 回复的阶段; 用 [agent] 取, 没有就建。 */
    val status = mutableStateMapOf<String, AgentStatus>()
    var typing by mutableStateOf<Who?>(null)
    var docked by mutableStateOf<List<DockedAgent>>(emptyList())
    /** 标题栏副标题, live = 用强调色 (有人在输入 / Agent 在干活)。 */
    var subtitle by mutableStateOf("")
    var live by mutableStateOf(false)
    var draft by mutableStateOf("")
    var replyTo by mutableStateOf<ChatMsg?>(null)
    var menuFor by mutableStateOf<String?>(null)
    var dockPick by mutableStateOf<String?>(null)
    var flash by mutableStateOf<Pair<String, Int>?>(null)
    var toast by mutableStateOf<String?>(null)
        internal set
    internal val fresh = mutableStateListOf<String>()
    private var seq = 0

    /** 追加一条; animate = 播入场 (实时到达的), 历史加载传 false。 */
    fun append(m: ChatMsg, animate: Boolean = true) { messages += m; if (animate) fresh += m.id }
    fun prepend(history: List<ChatMsg>) { messages.addAll(0, history) }
    fun update(id: String, f: (ChatMsg) -> ChatMsg) { val i = messages.indexOfFirst { it.id == id }; if (i >= 0) messages[i] = f(messages[i]) }
    fun remove(id: String) { messages.removeAll { it.id == id }; status.remove(id) }
    fun agent(id: String): AgentStatus = status.getOrPut(id) { AgentStatus() }
    fun toast(text: String?) { toast = text }

    /** 流式写入: 直接给全文 (插件自己累积), 界面按段落重排, 见 [StreamText]。 */
    fun stream(id: String, text: String, done: Boolean = false) = update(id) { it.copy(text = text, streaming = !done) }

    internal fun outgoing(text: String): ChatMsg =
        ChatMsg("local-${seq++}", me, text, clock(), replyTo = replyTo?.id, state = SendState.Sending)
}

/** 插件对界面动作的回应。只有 send 必须实现。 */
interface ChatRoomHandler {
    /** 发出一条 (界面已先以 "发送中" 插入); 返回是否成功, 失败会挂重发标记。 */
    suspend fun send(msg: ChatMsg): Boolean
    /** 长按菜单里在 复制 / 回复 之后追加的项 (转发, 收藏, 撤回, 删除...)。 */
    fun actions(msg: ChatMsg): List<ChatAction> = emptyList()
    fun onAvatar(who: Who) {}
    fun onBack() {}
    fun onMore() {}
}

/**
 * 整页聊天。title / count 是标题栏的群名与人数。复制与回复是内置的; 其余菜单项由 handler 给。
 * 插件接入只要: 建一个 ChatRoomState, 实现 send, 把收到的消息 append / stream 进去。
 */
@Composable
fun ChatRoom(state: ChatRoomState, handler: ChatRoomHandler, title: String, count: Int = 0, modifier: Modifier = Modifier) {
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val clip = LocalClipboardManager.current
    state.status.values.forEach { s -> key(s) { LaunchedEffect(s) { s.run() } } }
    LaunchedEffect(state.toast) { if (state.toast != null) { frameDelay(TOAST_MS); state.toast = null } }

    fun deliver(m: ChatMsg) {
        scope.launch {
            val ok = runCatching { handler.send(m) }.getOrDefault(false)
            state.update(m.id) { it.copy(state = if (ok) SendState.Sent else SendState.Failed) }
        }
    }
    fun send() {
        val t = state.draft.trim()
        if (t.isEmpty()) return
        val m = state.outgoing(t)
        state.append(m); state.draft = ""; state.replyTo = null
        deliver(m)
    }

    Box(modifier.fillMaxSize().chatBackdrop()) {
        Column(Modifier.fillMaxSize()) {
            ChatHeader(title, count, state.subtitle, state.live, onBack = handler::onBack, onMore = handler::onMore)
            Box(Modifier.weight(1f)) {
                ChatThread(
                    state.messages, list,
                    fresh = state.fresh.toSet(), typing = state.typing, agents = state.status, flash = state.flash,
                    contentPadding = PaddingValues(top = 8.dp, bottom = 12.dp),
                    menuFor = state.menuFor, onMenu = { state.menuFor = it },
                    actions = { m ->
                        listOf(
                            ChatAction("copy", "复制") { clip.setText(AnnotatedString(m.text)); state.toast("已复制") },
                            ChatAction("corner-up-left", "回复") { state.replyTo = m },
                        ) + handler.actions(m)
                    },
                    onQuote = { q ->
                        state.flash = q.id to ((state.flash?.second ?: 0) + 1)
                        val i = state.messages.indexOf(q)
                        if (i >= 0) scope.launch { list.animateScrollToItem(state.messages.size - 1 - i) }
                    },
                    onAvatar = handler::onAvatar,
                    onRetry = { m -> state.update(m.id) { it.copy(state = SendState.Sending) }; deliver(m) },
                )
                JumpToBottom(list, 0, 12.dp)
                ChatToast(state.toast, 16.dp)
            }
            ChatComposer(
                state.draft, { state.draft = it }, ::send,
                replyTo = state.replyTo, onCancelReply = { state.replyTo = null },
                agents = state.docked, dockSelected = state.dockPick, onDockSelect = { state.dockPick = it },
            )
        }
    }
}
