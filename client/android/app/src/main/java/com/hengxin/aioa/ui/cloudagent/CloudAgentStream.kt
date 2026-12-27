package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.net.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

// 直连远端事件流 (#187, 对照 Web ui/cloudagent/stream.ts 与协议 parseCloudAgentStreamEvent): 页面开着时拿这个账号自己接入的令牌连 <base>/api/v1/events, 不经 Hub;
// 快照 / 实时动态 / 输入中 / 状态 -> 忙闲与动态文字, 逐字 -> 临时气泡, 落定 -> 重取。连续失败几次显示 "回调" 并改成慢重试, 回到前台立即重连 (带 Last-Event-ID 续传)
enum class StreamState { Connecting, Live, Off }

data class CaLiveTool(val name: String, val status: String, val summary: String?)

sealed interface CaEvent {
    data class Delta(
        val agentId: String?, val accountId: String?, val messageId: String, val text: String, val tools: List<CaLiveTool>?,
        val projectId: String? = null, val media: List<CaMedia> = emptyList(),
        // 这条回复的最后一帧 (BotArk 转发 Hark 的逐字时给; 别处发起的回复靠它落定)
        val done: Boolean = false,
    ) : CaEvent
    // role: user / assistant (上游 bot 当 assistant); text / tools / media 是这一条落定的内容, 客户端仍按节流重取为准
    data class Done(
        val agentId: String?, val accountId: String?, val messageId: String,
        val role: String? = null, val text: String? = null, val tools: List<CaLiveTool>? = null, val media: List<CaMedia> = emptyList(), val projectId: String? = null,
    ) : CaEvent
    data class Activity(val items: List<CaActivity>) : CaEvent
    // 单个账号的忙闲 (activity / typing / status 事件); projectId 为空表示不知道是哪个会话
    data class Busy(val agentId: String?, val accountId: String?, val projectId: String?, val busy: Boolean, val text: String?) : CaEvent
}

private const val RETRY_MIN_MS = 2_000L
private const val RETRY_MAX_MS = 30_000L
// 连续失败这么多次后显示 "回调", 改为慢重试
private const val GIVE_UP = 3
private const val SLOW_RETRY_MS = 60_000L
private const val HTTP_UNAUTHORIZED = 401
private const val DATA = "data:"
private const val ID = "id:"
private const val K_ACCOUNT = "accountId"
private const val K_TEXT = "text"
private const val K_TOOLS = "tools"
private const val K_MEDIA = "media"
private const val K_PROJECT = "projectId"
private const val K_SESSION = "sessionId"
private const val K_CONVERSATION = "conversationId"
private val TOOL_STATE = mapOf("running" to "running", "completed" to "done", "errored" to "error")
// 上游 status 事件里算 "在忙" 的
private val BUSY_STATUS = setOf("busy", "working")

private fun JSONObject.t(k: String) = optString(k).trim().ifEmpty { null }
private fun JSONArray.objects() = (0 until length()).mapNotNull { optJSONObject(it) }

private fun tools(a: JSONArray?): List<CaLiveTool>? =
    a?.objects()?.map { CaLiveTool(it.t("name") ?: "tool", TOOL_STATE[it.optString("status")] ?: "running", it.t("summary")) }?.ifEmpty { null }

private fun activity(snapshot: JSONObject?): List<CaActivity> = snapshot?.optJSONArray("bots")?.objects()?.mapNotNull { b ->
    val id = b.t("id") ?: return@mapNotNull null
    CaActivity(id, b.t("activeAccountId"), b.optBoolean("activityBusy"), b.t("activityText"), b.t("activeSessionId"), b.t("activeSessionTitle"))
}.orEmpty()

/** 远端 SSE 的一条 data -> 事件; 认快照, 实时动态, 输入中, 状态, 逐字与落定, 其余 (审批) 忽略; 附件经 at 这条接入的 Hub 代理。 */
internal fun parseEvent(data: String, at: CaMediaAt? = null): CaEvent? {
    val e = runCatching { JSONObject(data) }.getOrNull() ?: return null
    val type = e.optString("type")
    if (type == "snapshot") return CaEvent.Activity(activity(e.optJSONObject("snapshot")))
    val msg = e.optJSONObject("message") ?: JSONObject()
    val agentId = e.t("botId") ?: msg.t("botId")
    val accountId = e.t(K_ACCOUNT) ?: msg.t(K_ACCOUNT)
    if (agentId == null && accountId == null) return null
    val media = at?.let { it.copy(accountId = accountId ?: it.accountId) }
    return when (type) {
        "activity" -> CaEvent.Busy(agentId, accountId, e.t(K_CONVERSATION) ?: e.t(K_SESSION) ?: e.t(K_PROJECT), e.optBoolean("busy"), e.t(K_TEXT))
        "typing" -> CaEvent.Busy(agentId, accountId, e.t(K_PROJECT) ?: e.t(K_SESSION), e.optBoolean("isTyping"), null)
        "status" -> CaEvent.Busy(agentId, accountId, null, e.optString("status").lowercase() in BUSY_STATUS, e.t("detail"))
        "message_delta" -> e.t("messageId")?.let {
            CaEvent.Delta(
                agentId, accountId, it, e.optString(K_TEXT), tools(e.optJSONArray(K_TOOLS)), e.t(K_PROJECT) ?: e.t(K_SESSION) ?: e.t(K_CONVERSATION),
                upstreamMedia(e.optJSONArray(K_MEDIA), media), e.optBoolean("done"),
            )
        }
        "message" -> CaEvent.Done(
            agentId, accountId, msg.optString("id"), msg.t("role")?.let { if (it == "bot") "assistant" else it }, msg.t(K_TEXT),
            tools(msg.optJSONArray(K_TOOLS)), upstreamMedia(msg.optJSONArray(K_MEDIA), media), msg.t(K_PROJECT) ?: e.t(K_PROJECT) ?: msg.t(K_CONVERSATION) ?: e.t(K_CONVERSATION) ?: msg.t(K_SESSION) ?: e.t(K_SESSION),
        )
        else -> null
    }
}

private fun owns(accountId: String?, agentId: String?, a: CaAccount) = accountId?.let { it == a.id } ?: (agentId != null && agentId == a.botId)

/** 事件是不是这个账号的: 带了 accountId 按它认, 否则按云端侧栏那一项 (botId)。 */
internal fun CaEvent.isFor(a: CaAccount): Boolean = when (this) {
    is CaEvent.Delta -> owns(accountId, agentId, a)
    is CaEvent.Done -> owns(accountId, agentId, a)
    is CaEvent.Busy -> owns(accountId, agentId, a)
    is CaEvent.Activity -> false
}

/** 逐字 / 落定是不是当前会话的: 给了会话 id 就要相等, 没给按账号算。 */
internal fun inSession(projectId: String?, session: String?) = projectId == null || projectId == session

private suspend fun listen(context: Context, url: String, token: String, at: CaMediaAt, lastId: String?, onId: (String) -> Unit, onOpen: () -> Unit, on: (CaEvent) -> Unit) = withContext(Dispatchers.IO) {
    val client = Net.client(context).newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()
    val req = Request.Builder().url(url).header("Authorization", "Bearer $token").header("Accept", "text/event-stream")
        .apply { lastId?.let { header("Last-Event-ID", it) } }.build()
    val call = client.newCall(req)
    // 协程取消时 readUtf8Line 还阻塞在读上 (要等下一次 ping 才醒): 子协程随取消立刻掐断连接, 读就抛出来, 旧连接不再挂着
    val guard = launch { try { awaitCancellation() } finally { call.cancel() } }
    try {
        read(call, at, onId, onOpen, on)
    } finally {
        guard.cancel()
    }
}

private suspend fun read(call: Call, at: CaMediaAt, onId: (String) -> Unit, onOpen: () -> Unit, on: (CaEvent) -> Unit) {
    call.execute().use { res ->
        if (!res.isSuccessful) error("事件流返回 ${res.code}")
        withContext(Dispatchers.Main) { onOpen() }
        val src = res.body?.source() ?: error("事件流没有内容")
        while (coroutineContext.isActive) {
            val line = src.readUtf8Line() ?: break
            when {
                line.startsWith(ID) -> line.removePrefix(ID).trim().takeIf { it.isNotEmpty() }?.let(onId)
                line.startsWith(DATA) -> parseEvent(line.removePrefix(DATA).trim(), at)?.let { ev -> withContext(Dispatchers.Main) { on(ev) } }
            }
        }
    }
}

/** 断线重连等多久: 先指数退避, 失败多了改成慢重试。 */
internal fun retryDelay(fails: Int): Long = if (fails >= GIVE_UP) SLOW_RETRY_MS else minOf(RETRY_MAX_MS, RETRY_MIN_MS shl fails)

/** 在页面里挂一条到远端的事件流; 换接入重连, 不在前台就断开, 回到前台立即重连; 页面离开时随组合取消。 */
@Composable
internal fun rememberCloudStream(api: CloudAgentApi, gateway: String, visible: Boolean, on: (CaEvent) -> Unit): StreamState {
    val context = LocalContext.current.applicationContext
    val cb by rememberUpdatedState(on)
    var state by remember { mutableStateOf(StreamState.Connecting) }
    // 最后收到的事件 id, 重连时续传 (同一条接入内)
    val last = remember(gateway) { arrayOfNulls<String>(1) }
    LaunchedEffect(gateway, visible) {
        if (gateway.isEmpty() || !visible) return@LaunchedEffect
        var fails = 0
        while (isActive) {
            if (state != StreamState.Off) state = StreamState.Connecting
            runCatching {
                val d = api.direct(gateway)
                listen(context, d.events, d.token, CaMediaAt(gateway, d.base), last[0], { last[0] = it }, { fails = 0; state = StreamState.Live }) { cb(it) }
            }.onFailure { fails++ }.exceptionOrNull()?.let { e ->
                // 缓存的管理密钥失效 (#1737): 丢掉重取, 下一轮用新的
                if (e.message?.endsWith(" $HTTP_UNAUTHORIZED") == true) runCatching { api.direct(gateway, true) }
            }
            if (!isActive) break
            if (fails >= GIVE_UP) state = StreamState.Off
            delay(retryDelay(fails))
        }
    }
    return state
}

/** 一个会话在界面上的忙闲与最近活动时间; 用来判断别处发起的回复是不是落定了。 */
internal data class SettleMark(val key: String, val busy: Boolean, val activityAt: Long)

/**
 * 别处发起的回复 (Hark 自己的会话, 定时任务, 另一端) 上游不发落定事件: 同一会话从忙变闲,
 * 或会话列表里它的最近活动时间往后挪了, 就该重取一次; 换了会话只记新值。
 */
internal fun settledSince(was: SettleMark?, now: SettleMark): Boolean {
    if (was == null || was.key != now.key) return false
    return (was.busy && !now.busy) || (was.activityAt > 0 && now.activityAt > was.activityAt)
}
