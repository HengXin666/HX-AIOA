package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.net.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

// 直连远端事件流 (#187, 对照 Web ui/cloudagent/stream.ts): 页面开着时拿主人的令牌自己连 <base>/api/v1/events, 不经 Hub;
// 连续失败几次就退回经插件按 3 秒取 reply。离开页面 (组合销毁) 即断开, 后台不挂连接
enum class StreamState { Connecting, Live, Off }

sealed interface CaEvent {
    val agentId: String
    data class Delta(override val agentId: String, val messageId: String, val text: String) : CaEvent
    data class Done(override val agentId: String, val messageId: String) : CaEvent
}

private const val RETRY_MIN_MS = 2_000L
private const val RETRY_MAX_MS = 30_000L
private const val GIVE_UP = 3
private const val DATA = "data:"

/** 远端 SSE 的一条 data -> 事件; 只认逐字与落定, 其余 (输入中, 状态, 快照) 忽略。 */
internal fun parseEvent(data: String): CaEvent? {
    val e = runCatching { JSONObject(data) }.getOrNull() ?: return null
    val msg = e.optJSONObject("message")
    val agentId = e.optString("botId").ifEmpty { msg?.optString("botId").orEmpty() }
    if (agentId.isEmpty()) return null
    return when (e.optString("type")) {
        "message_delta" -> e.optString("messageId").ifEmpty { null }?.let { CaEvent.Delta(agentId, it, e.optString("text")) }
        "message" -> CaEvent.Done(agentId, msg?.optString("id").orEmpty())
        else -> null
    }
}

private suspend fun listen(context: Context, url: String, token: String, onOpen: () -> Unit, on: (CaEvent) -> Unit) = withContext(Dispatchers.IO) {
    val client = Net.client(context).newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()
    val req = Request.Builder().url(url).header("Authorization", "Bearer $token").header("Accept", "text/event-stream").build()
    client.newCall(req).execute().use { res ->
        if (!res.isSuccessful) error("事件流返回 ${res.code}")
        onOpen()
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
    var state by remember { mutableStateOf(StreamState.Connecting) }
    LaunchedEffect(gateway) {
        if (gateway.isEmpty()) return@LaunchedEffect
        var fails = 0
        while (isActive) {
            state = StreamState.Connecting
            runCatching {
                val d = api.direct(gateway)
                listen(context, d.events, d.token, { fails = 0; state = StreamState.Live }, on)
            }.onFailure { fails++ }
            if (fails >= GIVE_UP) { state = StreamState.Off; break }
            delay(minOf(RETRY_MAX_MS, RETRY_MIN_MS shl fails))
        }
    }
    return state
}
