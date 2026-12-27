package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.ui.chat.SelfAvatar
import com.hengxin.aioa.kit.AgentPhase
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.ChatAction
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ChatNote
import com.hengxin.aioa.kit.ChatRoomHandler
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.isMe
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 云 Agent 对话接组件库整页聊天 ChatRoom (#230): 云端消息 -> ChatMsg, 直连逐字 -> 流式气泡 + Agent 阶段;
// 本端发的气泡在云端回显后沿用本地 id, 不重播入场也不闪。
// 上游 (BotArk) 不支持引用回复, 与 Web 一致降级: 发送时正文前拼引文 "> 原文前 80 字", 读回时拆开挂回被引用的那条
internal const val QUOTE_MAX = 80
internal const val NO_UPLOAD = "云端暂不支持上传"
internal const val WORKING_ID = "working"
internal const val FAILED_ID = "failed"
// ChatRoomState.outgoing 给本地气泡的 id 前缀
private const val LOCAL_PREFIX = "local-"
private const val QUOTE_HEAD = "> "
private const val PARA = "\n\n"
private const val TIME_FMT = "HH:mm"
private val SPACES = Regex("\\s+")
// 这些工具算 "读文件", 状态行合并成 "读取 N 个文件"
private val READ_TOOL = Regex("read|view|cat|open|glob|grep", RegexOption.IGNORE_CASE)

private fun flat(s: String) = s.replace(SPACES, " ").trim()

/** 引用回复的降级: 被引用的原文压成一行取前 80 字, 作为引文前缀拼在正文前。 */
internal fun quoteBody(quoted: String, body: String): String {
    val one = flat(quoted)
    if (one.isEmpty()) return body
    var end = minOf(one.length, QUOTE_MAX)
    // 不把一个表情 (代理对) 切成两半
    if (end < one.length && end > 0 && Character.isHighSurrogate(one[end - 1])) end--
    return "$QUOTE_HEAD${one.substring(0, end)}$PARA$body"
}

/** 读回时拆引文: "> 引文\n\n正文" -> (引文, 正文); 不是这个形状给 (null, 原文)。 */
internal fun splitQuote(text: String): Pair<String?, String> {
    val at = text.indexOf(PARA)
    if (!text.startsWith(QUOTE_HEAD) || at < 0) return null to text
    return text.substring(QUOTE_HEAD.length, at).trim().ifEmpty { null } to text.substring(at + PARA.length)
}

/** 复制与引用用的纯文本: 有正文用正文, 否则把 Markdown 块拼起来。 */
internal fun plainOf(m: CaMessage): String =
    m.text.ifBlank { m.blocks.filterIsInstance<CaBlock.Md>().joinToString(PARA) { it.text } }

internal fun hhmm(ts: Long): String = SimpleDateFormat(TIME_FMT, Locale.getDefault()).format(Date(ts))

/**
 * 云端消息排成 ChatRoom 的消息; 时间缺的沿用上一条 (再没有用 now), 免得被分到 1970 年。
 * 自己发的带引文前缀就拆开, 引文对得上前面某条时挂成回复; alias 是云端 id -> 本地气泡 id。
 */
internal fun toRoom(view: List<CaMessage>, me: Who, agent: Who, alias: Map<String, String>, now: Long): List<ChatMsg> {
    var last = 0L
    val out = mutableListOf<ChatMsg>()
    view.filter(::hasBody).forEach { m ->
        val ts = m.at.takeIf { it > 0 } ?: last.takeIf { it > 0 } ?: now
        last = ts
        val id = alias[m.id] ?: m.id
        if (!m.mine) {
            out += ChatMsg(id, agent, plainOf(m), hhmm(ts))
            return@forEach
        }
        val (q, body) = splitQuote(m.text)
        val ref = q?.let { k -> out.lastOrNull { flat(it.text).startsWith(k) } }
        out += ChatMsg(id, me, if (ref != null) body else m.text, hhmm(ts), replyTo = ref?.id)
    }
    return out
}

/** 直连逐字里的工具进度 -> Agent 阶段: 有在跑的工具就是读文件 / 执行工具, 出字了是写字, 否则思考中。 */
internal fun phaseOf(tools: List<CaLiveTool>?, text: String): AgentPhase {
    val t = tools?.lastOrNull { it.status == "running" }
    return when {
        t != null -> if (READ_TOOL.containsMatchIn(t.name)) AgentPhase.Reading(t.summary ?: t.name) else AgentPhase.Tool(t.name)
        text.isNotEmpty() -> AgentPhase.Writing
        else -> AgentPhase.Thinking
    }
}

/** 正在回复的那一条: 云端 messageId (直连给了的话), 正文, 工具进度。 */
internal data class CaWorking(val id: String, val text: String, val tools: List<CaLiveTool>?)

/** 一个账号对话的 ChatRoomState 与云端消息对齐; 换会话先 [reset]。 */
internal class CaRoom(val room: ChatRoomState) {
    /** 显示 id -> 云端消息, 自定义正文 (工具卡片, Markdown, 附件) 按它画。 */
    val source = mutableStateMapOf<String, CaMessage>()
    // 本地气泡 id -> 实际发出的正文 (可能带引文), 云端回显时按它认领
    private val sent = mutableMapOf<String, String>()
    private val alias = mutableMapOf<String, String>()
    private val posted = mutableMapOf<String, AgentPhase>()

    fun reset() {
        room.messages.clear(); room.status.clear(); room.replyTo = null; room.menuFor = null
        source.clear(); sent.clear(); alias.clear(); posted.clear()
    }

    fun sent(localId: String, body: String) { sent[localId] = flat(body) }

    /** 云端消息在屏上的 id: 我发的被本地气泡认领过就是本地 id (看对话定位按它滚)。 */
    fun shownId(serverId: String): String = alias[serverId] ?: serverId

    /** noOlder: 上游说没有更早的了, 最前面放一行 "没有更早的消息"。 */
    fun sync(server: List<CaMessage>, working: CaWorking?, failed: String?, me: Who, agent: Who, now: Long, noOlder: Boolean = false) {
        server.filter { it.mine && it.id !in alias }.forEach { m ->
            val local = sent.entries.firstOrNull { it.value == flat(m.text) }?.key ?: return@forEach
            alias[m.id] = local
            sent.remove(local)
        }
        val shown = server.filter { it.id != working?.id }
        val base = toRoom(shown, me, agent, alias, now)
        val ids = base.mapTo(HashSet()) { it.id }
        val cur = room.messages.toList()
        val wAt = cur.indexOfFirst { it.id == working?.id }
        // 还没被云端回显的本地气泡 (发送中 / 失败待重发) 留着; 运行中插的话排在回复气泡后面
        val (after, before) = cur.filter { it.id.startsWith(LOCAL_PREFIX) && it.id !in ids }.partition { wAt >= 0 && cur.indexOf(it) > wAt }
        val head = listOfNotNull(if (noOlder && base.isNotEmpty()) ChatMsg(NO_OLDER_ID, agent, TXT_CA_NO_OLDER, "", divider = "", notice = true) else null)
        val next = head + base + before + listOfNotNull(working?.let { ChatMsg(it.id, agent, it.text, hhmm(now), streaming = true) }) + after +
            listOfNotNull(failed?.let { ChatMsg(FAILED_ID, agent, "回复没有完成, $it", hhmm(now)) })
        shown.forEach { m -> val id = alias[m.id] ?: m.id; if (source[id] != m) source[id] = m }
        source.keys.filter { it !in ids }.forEach { source.remove(it) }
        apply(next)
        working?.let { w -> post(w.id, phaseOf(w.tools, w.text)) }
        room.status.keys.filter { it != working?.id }.forEach { room.status.remove(it); posted.remove(it) }
    }

    private fun post(id: String, phase: AgentPhase) {
        val fresh = id !in room.status
        val s = room.agent(id)
        // 状态机从空闲只能先进思考中, 第一帧补一个
        if (fresh && phase != AgentPhase.Thinking) s.post(AgentPhase.Thinking)
        if (posted[id] != phase) { s.post(phase); posted[id] = phase }
    }

    // 只改有变化的: 前面一致就原地更新并追加新的 (播入场), 顺序变了才整表换 (不播)
    private fun apply(next: List<ChatMsg>) {
        val list = room.messages
        val animate = list.isNotEmpty()
        val keep = next.mapTo(HashSet()) { it.id }
        list.filter { it.id !in keep }.forEach { room.remove(it.id) }
        if (list.map { it.id } == next.take(list.size).map { it.id }) {
            val n = list.size
            for (i in 0 until n) {
                val m = next[i].let { x -> if (x.replyTo == null && list[i].replyTo != null) x.copy(replyTo = list[i].replyTo) else x }
                // 本地气泡的投递状态由界面管, 云端这边不覆盖
                val v = if (m.id.startsWith(LOCAL_PREFIX)) m.copy(state = list[i].state) else m
                if (v != list[i]) list[i] = v
            }
            next.drop(n).forEach { room.append(it, animate) }
        } else {
            list.clear()
            list.addAll(next)
        }
    }
}

/** 云 Agent 对界面动作的回应; 每次组合新建, 拿到的都是最新的会话与回调。 */
internal class CaHandler(
    private val ca: CaRoom,
    private val post: suspend (String) -> Boolean,
    private val stop: () -> Unit,
    private val info: () -> Unit,
    private val back: () -> Unit,
    private val tray: List<ChatAction>,
    private val more: () -> Unit,
    private val older: () -> Unit = {},
) : ChatRoomHandler {
    override suspend fun send(msg: ChatMsg): Boolean {
        val quoted = msg.replyTo?.let { id -> ca.room.messages.firstOrNull { it.id == id } }
        val body = quoted?.let { quoteBody(it.text, msg.text) } ?: msg.text
        ca.sent(msg.id, body)
        return post(body)
    }
    override fun onStop() = stop()
    override fun onAvatar(who: Who) = info()
    // 自己是账号头像, 对面是云 Agent 账号形象 (同 Web cloudagent/Messages)
    override fun avatar(who: Who): @Composable (Dp) -> Unit = if (who.isMe) { size: Dp -> SelfAvatar(size) } else { size: Dp -> AccountAvatar(who.id, size) }
    override fun onMore() = more()
    override fun onBack() = back()
    override fun extras(): List<ChatAction> = tray
    // 翻到最早几条附近: 取上一页 (会连着调, 由对话页去重)
    override fun onReachTop() = older()
    override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? {
        if (msg.id == FAILED_ID) return { _: Color -> ChatNote(msg.text, Aioa.colors.danger) }
        if (msg.streaming) return null
        val m = ca.source[msg.id] ?: return null
        // 自己发的用拆掉引文后的正文 (引文已挂成回复)
        val text = if (msg.who.isMe) msg.text else m.text
        return { fg: Color -> CaBody(m, fg, text) }
    }
}
