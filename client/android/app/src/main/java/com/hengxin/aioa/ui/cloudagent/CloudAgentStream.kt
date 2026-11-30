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
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

// 直连远端事件流 (#187, 对照 Web ui/cloudagent/stream.ts 与协议 parseCloudAgentStreamEvent): 页面开着时拿这个账号自己接入的令牌连 <base>/api/v1/events, 不经 Hub;
// 快照 -> 每个账号的实时动态, 逐字 -> 临时气泡, 落定 -> 重取。连续失败几次就退回轮询。离开页面 (组合销毁) 即断开, 后台不挂连接
enum class StreamState { Connecting, Live, Off }

data class CaLiveTool(val name: String, val status: String, val summary: String?)

sealed interface CaEvent {
    data class Delta(val agentId: String, val accountId: String?, val messageId: String, val text: String, val tools: List<CaLiveTool>?) : CaEvent
    data class Done(val agentId: String, val accountId: String?, val messageId: String) : CaEvent
    data class Activity(val items: List<CaActivity>) : CaEvent
}

private const val RETRY_MIN_MS = 2_000L
private const val RETRY_MAX_MS = 30_000L
private const val GIVE_UP = 3
private const val DATA = "data:"
private const val K_ACCOUNT = "accountId"
private val TOOL_STATE = mapOf("running" to "running", "completed" to "done", "errored" to "error")

private fun JSONObject.t(k: String) = optString(k).trim().ifEmpty { null }
private fun JSONArray.objects() = (0 until length()).mapNotNull { optJSONObject(it) }

private fun tools(a: JSONArray?): List<CaLiveTool>? =
    a?.objects()?.map { CaLiveTool(it.t("name") ?: "tool", TOOL_STATE[it.optString("status")] ?: "running", it.t("summary")) }?.ifEmpty { null }

private fun activity(snapshot: JSONObject?): List<CaActivity> = snapshot?.optJSONArray("bots")?.objects()?.mapNotNull { b ->
    val id = b.t("id") ?: return@mapNotNull null
    CaActivity(id, b.t("activeAccountId"), b.optBoolean("activityBusy"), b.t("activityText"), b.t("activeSessionId"), b.t("activeSessionTitle"))
}.orEmpty()

/** 远端 SSE 的一条 data -> 事件; 只认快照, 逐字与落定, 其余 (输入中, 状态) 忽略。 */
internal fun parseEvent(data: String): CaEvent? {
    val e = runCatching { JSONObject(data) }.getOrNull() ?: return null
    if (e.optString("type") == "snapshot") return CaEvent.Activity(activity(e.optJSONObject("snapshot")))
    val msg = e.optJSONObject("message") ?: JSONObject()
    val agentId = e.t("botId") ?: msg.t("botId") ?: return null
    val accountId = e.t(K_ACCOUNT) ?: msg.t(K_ACCOUNT)
    return when (e.optString("type")) {
        "message_delta" -> e.t("messageId")?.let { CaEvent.Delta(agentId, accountId, it, e.optString("text"), tools(e.optJSONArray("tools"))) }
        "message" -> CaEvent.Done(agentId, accountId, msg.optString("id"))
        else -> null
    }
}

/** 事件是不是这个账号的: 带了 accountId 按它认, 否则按云端侧栏那一项 (botId)。 */
internal fun CaEvent.isFor(a: CaAccount): Boolean = when (this) {
    is CaEvent.Delta -> accountId?.let { it == a.id } ?: (agentId == a.botId)
    is CaEvent.Done -> accountId?.let { it == a.id } ?: (agentId == a.botId)
    is CaEvent.Activity -> false
}

private suspend fun listen(context: Context, url: String, token: String, onOpen: () -> Unit, on: (CaEvent) -> Unit) = withContext(Dispatchers.IO) {
    val client = Net.client(context).newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()
    val req = Request.Builder().url(url).header("Authorization", "Bearer $token").header("Accept", "text/event-stream").build()
    client.newCall(req).execute().use { res ->
        if (!res.isSuccessful) error("事件流返回 ${res.code}")
        withContext(Dispatchers.Main) { onOpen() }
        val src = res.body?.source() ?: error("事件流没有内容")
        while (coroutineContext.isActive) {
            val line = src.readUtf8Line() ?: break
            if (line.startsWith(DATA)) parseEvent(line.removePrefix(DATA).trim())?.let { ev -> withContext(Dispatchers.Main) { on(ev) } }
        }
    }
}

/** 在页面里挂一条到远端的事件流; 换接入重连, 页面离开时随组合取消。 */
@Composable
internal fun rememberCloudStream(api: CloudAgentApi, gateway: String, on: (CaEvent) -> Unit): StreamState {
    val context = LocalContext.current.applicationContext
    val cb by rememberUpdatedState(on)
    var state by remember { mutableStateOf(StreamState.Connecting) }
    LaunchedEffect(gateway) {
        if (gateway.isEmpty()) return@LaunchedEffect
        var fails = 0
        while (isActive) {
            state = StreamState.Connecting
            runCatching {
                val d = api.direct(gateway)
                listen(context, d.events, d.token, { fails = 0; state = StreamState.Live }) { cb(it) }
            }.onFailure { fails++ }
            if (!isActive) break
            if (fails >= GIVE_UP) { state = StreamState.Off; break }
            delay(minOf(RETRY_MAX_MS, RETRY_MIN_MS shl fails))
        }
    }
    return state
}
