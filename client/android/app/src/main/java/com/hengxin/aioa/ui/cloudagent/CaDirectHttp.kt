package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import com.hengxin.aioa.net.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit

/**
 * 主人读写直连网关 (#1737 v2 P2, 同 Web ca-direct.ts): 经切点 cloud-agent.direct.route (core: 主人用管理密钥) 带缓存的密钥直调 <base>/api/v1/..., 不经 CF;
 * 网关回 401 丢掉密钥重取一次; 连不上 (网络, DNS) 才回落旧 CF 代理, 这条接入记住 OFF_MS 内都走代理。
 */
internal class CaDirectHttp(private val context: Context, private val fetchKey: suspend (String) -> CaDirect) {
    /** 直连连不上: 调用方回落代理。 */
    class Off(message: String) : IOException(message)

    private companion object {
        const val PREFIX = "/api/v1"
        const val OFF_MS = 60 * 60_000L
        const val TIMEOUT_S = 20L
        const val HTTP_UNAUTHORIZED = 401
        const val BAD_GATEWAY = 502
        const val CODE = "cloud_agent"
        const val JSON_TYPE = "application/json"
        val BODY_METHODS = setOf("POST", "PUT", "PATCH")
        // 网关原样带回的状态 (同协议 cloudDirectFail): 402 / 429 额度用完
        val PASS = setOf(400, HTTP_UNAUTHORIZED, 403, 404, 409, 402, 429)
        val off = HashMap<String, Long>()
    }

    /** 切点 cloud-agent.direct.route 的 core: 记着连不上时 null (走旧代理), 否则主人用管理密钥。 */
    suspend fun route(gateway: String): CaDirect? {
        synchronized(off) { off[gateway]?.let { if (System.currentTimeMillis() - it < OFF_MS) return null else off.remove(gateway) } }
        CaKeys.get(context, gateway)?.let { if (it.base != null) return it }
        val d = runCatching { fetchKey(gateway) }.getOrNull()?.takeIf { it.base != null } ?: return null
        CaKeys.put(context, gateway, d)
        return d
    }

    private fun once(d: CaDirect, method: String, path: String, body: JSONObject?): Pair<Int, String> {
        val payload = body ?: if (method in BODY_METHODS) JSONObject() else null
        val req = Request.Builder().url(d.base + PREFIX + path).header("Authorization", "Bearer ${d.token}")
            .method(method, payload?.toString()?.toRequestBody(JSON_TYPE.toMediaType())).build()
        val client = Net.client(context).newBuilder().callTimeout(TIMEOUT_S, TimeUnit.SECONDS).build()
        return client.newCall(req).execute().use { it.code to it.body?.string().orEmpty() }
    }

    /** 调一次网关; 错误抛 [CloudAgentApi.CaError] (状态与说法同代理), 连不上抛 [Off]。 */
    suspend fun call(gateway: String, first: CaDirect, method: String, path: String, body: JSONObject? = null): JSONObject = withContext(Dispatchers.IO) {
        var d = first
        var r = try { once(d, method, path, body) } catch (e: IOException) { throw markOff(gateway, e) }
        if (r.first == HTTP_UNAUTHORIZED) {
            CaKeys.drop(context, gateway)
            CaRegistry.drop(context) // 主人密钥失效: 登记清单也作废 (#1737 P1), 下次重取
            d = fetchKey(gateway).also { CaKeys.put(context, gateway, it) }
            r = try { once(d, method, path, body) } catch (e: IOException) { throw markOff(gateway, e) }
        }
        val (code, text) = r
        val o = runCatching { JSONObject(text) }.getOrNull()
        if (code in 200..299 && o != null && o.opt("ok") != false) return@withContext o
        val msg = o?.optJSONObject("error")?.optString("message")?.ifEmpty { null } ?: o?.optString("error")?.ifEmpty { null } ?: text.take(200)
        val pass = code in PASS
        throw CloudAgentApi.CaError(if (pass && msg.isNotEmpty()) msg else "云端接口返回 $code", if (pass) code else BAD_GATEWAY, CODE)
    }

    // 超时不算连不上 (网关可能已收下), 照代理的说法报 502
    private fun markOff(gateway: String, e: IOException): Exception {
        if (e is InterruptedIOException) return CloudAgentApi.CaError("云端 $TIMEOUT_S 秒没回 (超时), 网关可能已经收下", BAD_GATEWAY, CODE)
        synchronized(off) { off[gateway] = System.currentTimeMillis() }
        return Off(e.message ?: "连不上网关")
    }
}
