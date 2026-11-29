package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

// 云 Agent 网关 (插件 hengxin666.cloud-agent, #187, 对照 Web client/web/src/core/cloud-agent.ts) 的数据与接口。接口见 docs/api/cloud-agent.md

internal const val CA_PATH = "api/v1/cloud-agent"
internal const val CA_GATEWAYS = "gateways"
// 页面开着时轮询回复的间隔, 与协议 CLOUD_AGENT_POLL_MS 一致; 最长等多久与 CLOUD_AGENT_WATCH_MAX_MS 一致
internal const val CA_POLL_MS = 3_000L
internal const val CA_WAIT_MAX_MS = 30 * 60_000L
internal const val CA_HISTORY = 50
private const val GET = "GET"
private const val POST = "POST"
private const val PATCH = "PATCH"
private const val DELETE = "DELETE"
private const val K_NAME = "name"
private const val K_ID = "id"
private const val K_TEXT = "text"
private const val K_ACCOUNT = "accountId"
private const val K_PROJECT = "projectId"
private const val K_MESSAGE = "messageId"

data class CaGateway(val id: String, val name: String, val base: String, val version: String?, val error: String?, val probed: Boolean, val notify: Boolean = false) {
    val ok get() = error == null
}
data class CaGroup(val id: String, val name: String, val collapsed: Boolean)
data class CaAgent(
    val id: String, val name: String, val groupId: String, val accountId: String,
    val sessionTitle: String?, val status: String?, val pinned: Boolean, val lastActivityAt: Long,
)
data class CaWorkspace(val groups: List<CaGroup>, val agents: List<CaAgent>)
data class CaProject(val id: String, val title: String)
sealed interface CaBlock {
    data class Md(val text: String) : CaBlock
    data class Tool(val name: String, val status: String, val summary: String?) : CaBlock
    data class Status(val state: String, val text: String?) : CaBlock
    data class Err(val text: String) : CaBlock
}
data class CaMessage(val id: String, val mine: Boolean, val text: String, val blocks: List<CaBlock>, val at: Long)
data class CaMeter(val id: String, val label: String, val used: Double, val limit: Double, val unit: String, val percent: Double, val resetAt: Long)
data class CaQuotaAccount(val id: String, val name: String, val meters: List<CaMeter>, val error: String?)
data class CaWatch(val id: String, val agentName: String, val text: String)
data class CaTarget(val gateway: String, val agentId: String, val accountId: String? = null, val projectId: String? = null) {
    val session get() = accountId != null && projectId != null
}
data class CaSent(val messageId: String?, val accountId: String?, val projectId: String?, val watched: Boolean)
data class CaReply(val pending: Boolean, val reply: CaMessage?)
data class CaDirect(val events: String, val token: String)

private fun JSONObject.s(k: String) = optString(k).ifEmpty { null }
private fun <T> JSONArray?.map(f: (JSONObject) -> T): List<T> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it)?.let(f) }

internal fun parseGateways(b: JSONObject): List<CaGateway> = b.optJSONArray("gateways").map(::parseGateway)

private fun parseGateway(o: JSONObject): CaGateway {
    val h = o.optJSONObject("health")
    return CaGateway(
        o.optString(K_ID), o.optString(K_NAME), o.optString("base"), h?.s("version"), o.s("error"), h != null || o.has("error"),
        o.optJSONObject("notify")?.optBoolean("enabled") == true,
    )
}

internal fun parseWorkspace(b: JSONObject): CaWorkspace = CaWorkspace(
    b.optJSONArray("groups").map { CaGroup(it.optString(K_ID), it.optString(K_NAME), it.optBoolean("collapsed")) },
    b.optJSONArray("agents").map {
        CaAgent(it.optString(K_ID), it.optString(K_NAME), it.optString("groupId"), it.optString(K_ACCOUNT), it.s("sessionTitle"), it.s("status"), it.optBoolean("pinned"), it.optLong("lastActivityAt"))
    },
)

internal fun parseMessage(o: JSONObject): CaMessage {
    val blocks = o.optJSONArray("blocks").map { b ->
        when (b.optString("type")) {
            "tool" -> CaBlock.Tool(b.optString(K_NAME), b.optString("status"), b.s("summary"))
            "status" -> CaBlock.Status(b.optString("state"), b.s(K_TEXT))
            "error" -> CaBlock.Err(b.optString(K_TEXT))
            else -> CaBlock.Md(b.optString(K_TEXT))
        }
    }
    return CaMessage(o.optString(K_ID), o.optString("role") == "user", o.optString(K_TEXT), blocks, o.optLong("createdAt"))
}

private fun parseMeter(o: JSONObject): CaMeter {
    val used = o.optDouble("used", 0.0)
    val limit = o.optDouble("limit", 0.0)
    val pct = if (o.has("percent")) o.optDouble("percent", 0.0) else if (limit > 0) used / limit * PERCENT else 0.0
    return CaMeter(o.optString(K_ID), o.optString("label"), used, limit, o.optString("unit"), pct, o.optLong("resetAt"))
}

internal fun parseQuota(b: JSONObject): List<CaQuotaAccount> = b.optJSONArray("accounts").map { a ->
    CaQuotaAccount(a.optString(K_ACCOUNT), a.optString(K_NAME), a.optJSONArray("meters").map(::parseMeter), a.s("error"))
}

internal const val PERCENT = 100.0

/** 服务端接口; 只能在协程里调, 自己切到 IO; 失败抛 [CaError], message 是给人看的原因, code 是 HTTP 状态。 */
internal class CloudAgentApi(private val context: Context) {
    class CaError(message: String, val code: Int) : IllegalStateException(message)

    private suspend fun call(method: String, segs: List<String>, body: JSONObject? = null, query: Map<String, String> = emptyMap()): JSONObject = withContext(Dispatchers.IO) {
        val r = Api.call(context, method, listOf(CA_PATH) + segs, body, query)
        r.body ?: throw CaError(r.error ?: "请求失败", r.code)
    }

    suspend fun gateways(health: Boolean = false) = parseGateways(call(GET, listOf(CA_GATEWAYS), query = if (health) mapOf("health" to "1") else emptyMap()))
    suspend fun add(name: String, base: String, token: String) {
        call(POST, listOf(CA_GATEWAYS), JSONObject().put(K_NAME, name).put("base", base).put("token", token))
    }
    suspend fun rename(id: String, name: String) {
        call(PATCH, listOf(CA_GATEWAYS, id), JSONObject().put(K_NAME, name))
    }
    suspend fun remove(id: String) {
        call(DELETE, listOf(CA_GATEWAYS, id))
    }
    /** 后台提醒开关: 打开或关闭这条接入的云端 webhook。 */
    suspend fun setNotify(id: String, enabled: Boolean) {
        call(POST, listOf(CA_GATEWAYS, id, "notify"), JSONObject().put("enabled", enabled))
    }
    suspend fun health(id: String): String? = call(GET, listOf(CA_GATEWAYS, id, "health")).let { if (it.optBoolean("ok")) it.optString("version").ifEmpty { "在线" } else null }
    /** 直连远端事件流用的地址与令牌 (#187), 只放内存。 */
    suspend fun direct(id: String): CaDirect = call(GET, listOf(CA_GATEWAYS, id, "direct")).let { CaDirect(it.optString("events"), it.optString("token")) }
    suspend fun workspace(id: String) = parseWorkspace(call(GET, listOf(CA_GATEWAYS, id, "workspace")))
    suspend fun quota(id: String) = parseQuota(call(GET, listOf(CA_GATEWAYS, id, "quota")))
    suspend fun projects(id: String, accountId: String): List<CaProject> =
        call(GET, listOf(CA_GATEWAYS, id, "accounts", accountId, "projects")).optJSONArray("projects").map { CaProject(it.optString(K_ID), it.optString("title").ifEmpty { it.optString(K_ID) }) }

    private fun segsOf(t: CaTarget, tail: String) =
        if (t.session) listOf(CA_GATEWAYS, t.gateway, "accounts", t.accountId!!, "projects", t.projectId!!, tail) else listOf(CA_GATEWAYS, t.gateway, "agents", t.agentId, tail)

    suspend fun messages(t: CaTarget): List<CaMessage> =
        call(GET, segsOf(t, "messages"), query = mapOf("limit" to CA_HISTORY.toString())).optJSONArray("messages").map(::parseMessage)

    /** 发送; 回复由调用方拿 messageId 轮询 reply 接口。 */
    suspend fun send(t: CaTarget, text: String): CaSent {
        val b = call(POST, segsOf(t, "messages"), JSONObject().put(K_TEXT, text))
        return CaSent(b.s(K_MESSAGE), b.s(K_ACCOUNT), b.s(K_PROJECT), false)
    }

    suspend fun reply(t: CaTarget, messageId: String): CaReply {
        val q = buildMap {
            put(K_MESSAGE, messageId)
            t.accountId?.let { put(K_ACCOUNT, it) }
            t.projectId?.let { put(K_PROJECT, it) }
        }
        val b = call(GET, listOf(CA_GATEWAYS, t.gateway, "agents", t.agentId, "reply"), query = q)
        return CaReply(b.optBoolean("pending", true), b.optJSONObject("reply")?.let(::parseMessage))
    }

    suspend fun watches(): List<CaWatch> = call(GET, listOf("watches")).optJSONArray("watches").map {
        CaWatch(it.optString(K_ID), it.optString("agentName").ifEmpty { it.optString("agentId") }, it.optString(K_TEXT))
    }
    suspend fun dropWatch(id: String) {
        call(DELETE, listOf("watches", id))
    }
}
