package com.hengxin.aioa.net

import android.content.Context
import com.hengxin.aioa.Constants
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.Proxy
import java.util.concurrent.TimeUnit

// mihomo external-controller 的最小封装, 只走本机回环, 不经过代理
class ProxyController(context: Context) {

    private val secret = ProxyCore.secret(context)
    private val client = Net.base.newBuilder()
        .proxy(Proxy.NO_PROXY)
        .readTimeout(Constants.PROXY_TEST_TIMEOUT_MS * 2L, TimeUnit.MILLISECONDS)
        .build()

    // 只测这一个节点的延迟, 超时或失败返回 null; 不用 group/delay, 它会让每个节点同时建一次上游会话
    fun delay(name: String): Int? {
        val url = providerUrl().addPathSegment(name).addPathSegment("healthcheck")
            .addQueryParameter("url", Constants.PROXY_TEST_URL)
            .addQueryParameter("timeout", Constants.PROXY_TEST_TIMEOUT_MS.toString())
            .build()
        return call(Request.Builder().url(url).get())?.optInt("delay")?.takeIf { it > 0 }
    }

    // 订阅解析出的全部节点, 带最近一次测速结果 (0 表示未测或超时)
    fun nodes(): List<NodeInfo> {
        val list = call(Request.Builder().url(providerUrl().build()).get())?.optJSONArray("proxies") ?: return emptyList()
        return (0 until list.length()).map { i ->
            val o = list.getJSONObject(i)
            val history = o.optJSONArray("history")
            val delay = if (history != null && history.length() > 0) history.getJSONObject(history.length() - 1).optInt("delay") else 0
            NodeInfo(o.optString("name"), o.optString("type"), delay)
        }
    }

    // 让内核立刻重新下载订阅
    fun refreshSubscription(): Boolean = send(
        Request.Builder()
            .url(providerUrl().build())
            .put("".toRequestBody(JSON)),
    )

    // 内核当前承载的连接数, 空闲停机前确认没有正在进行的请求; 查不到按 0 处理
    fun activeConnections(): Int {
        val url = base().addPathSegment("connections").build()
        return call(Request.Builder().url(url).get())?.optJSONArray("connections")?.length() ?: 0
    }

    fun current(): String? = call(Request.Builder().url(groupUrl()).get())?.optString("now")?.ifEmpty { null }

    fun select(name: String): Boolean = send(
        Request.Builder().url(groupUrl()).put(JSONObject().put("name", name).toString().toRequestBody(JSON)),
    )

    private fun providerUrl(): HttpUrl.Builder = base().addPathSegment("providers").addPathSegment("proxies").addPathSegment(PROVIDER)

    private fun groupUrl(): HttpUrl = base().addPathSegment("proxies").addPathSegment(Constants.PROXY_GROUP).build()

    private fun base(): HttpUrl.Builder = HttpUrl.Builder()
        .scheme("http")
        .host(Constants.LOOPBACK)
        .port(Constants.PROXY_CONTROLLER_PORT)

    // 诊断用: 原样返回状态码和正文开头
    fun raw(vararg segments: String): String = runCatching {
        val b = base()
        segments.forEach { b.addPathSegment(it) }
        client.newCall(Request.Builder().url(b.build()).header(AUTH, "Bearer $secret").build()).execute().use { resp ->
            "HTTP ${resp.code} " + resp.body?.string().orEmpty().take(RAW_MAX)
        }
    }.getOrElse { "出错: ${it.message}" }

    private fun call(builder: Request.Builder): JSONObject? = runCatching {
        client.newCall(builder.header(AUTH, "Bearer $secret").build()).execute().use { resp ->
            if (!resp.isSuccessful) null else JSONObject(resp.body?.string().orEmpty())
        }
    }.getOrNull()

    private fun send(builder: Request.Builder): Boolean = runCatching {
        client.newCall(builder.header(AUTH, "Bearer $secret").build()).execute().use { it.isSuccessful }
    }.getOrDefault(false)

    companion object {
        const val PROVIDER = "sub"
        private const val RAW_MAX = 400
        private const val AUTH = "Authorization"
        private val JSON = "application/json".toMediaType()
    }
}

data class NodeInfo(val name: String, val type: String, val delayMs: Int)
