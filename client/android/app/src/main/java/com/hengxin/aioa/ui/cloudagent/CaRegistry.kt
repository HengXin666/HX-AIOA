package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.Net
import com.hengxin.aioa.proto.ApiPaths
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

// 网关登记清单 (#1737 P1, 对照 Web core/ca-registry.ts 与协议 plugin-cloud-agent-registry.ts):
// 本机偏好缓存 24 小时, 命中零请求; 过期带 If-None-Match 验; 自己增删改先作废; CF 连不上或 5xx 用旧缓存
internal object CaRegistry {
    // 与协议 CA_REGISTRY_STORAGE_PREFIX / CA_REGISTRY_TTL_S / CA_GATEWAY_HEALTH_PATH / CLOUD_AGENT_HEALTH_MS 一致
    private const val PREFIX = "ca.registry."
    private const val TTL_S = 86_400L
    private const val HEALTH_PATH = "/api/v1/health"
    private const val HEALTH_MS = 5_000L
    private const val MS = 1000L
    private const val K_REV = "rev"
    private const val K_TTL = "ttl"
    private const val K_AT = "at"
    private const val K_GATEWAYS = "gateways"
    private const val K_NOTIFY = "notify"
    private const val OWNER = "owner"
    private const val SERVER_ERROR = 500

    enum class Decision { HIT, REVALIDATE, FETCH }
    data class Cached(val rev: String, val ttl: Long, val at: Long, val gateways: List<CaGateway>)

    /** 切点 cloud-agent.registry.cache 的 core (同协议 caRegistryDecide)。 */
    fun decide(uid: String?, cached: Cached?, now: Long): Decision = when {
        uid.isNullOrEmpty() || cached == null || cached.rev.isEmpty() -> Decision.FETCH
        now - cached.at in 0 until cached.ttl * MS -> Decision.HIT
        else -> Decision.REVALIDATE
    }

    /** 服务端回包或本机缓存; 形状不对返回 null (当作没缓存)。 */
    fun parse(o: JSONObject?, at: Long): Cached? {
        val rev = o?.optString(K_REV).orEmpty()
        val arr = o?.optJSONArray(K_GATEWAYS) ?: return null
        if (rev.isEmpty()) return null
        val list = (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
            .filter { it.optString("id").isNotEmpty() && it.optString("base").isNotEmpty() && it.optString("role") == OWNER }
            .map { CaGateway(it.optString("id"), it.optString("name").ifEmpty { it.optString("id") }, it.optString("base"), null, null, false, it.optBoolean(K_NOTIFY)) }
        val ttl = o.optLong(K_TTL, TTL_S).takeIf { it > 0 } ?: TTL_S
        return Cached(rev, ttl, at, list)
    }

    private fun prefs(context: Context) = context.getSharedPreferences(CA_PREFS, Context.MODE_PRIVATE)

    private fun read(context: Context, uid: String): Cached? = runCatching {
        prefs(context).getString(PREFIX + uid, null)?.let { JSONObject(it) }?.let { parse(it, it.optLong(K_AT, -1)) }
    }.getOrNull()?.takeIf { it.at >= 0 }

    private fun write(context: Context, uid: String, c: Cached) {
        val gws = JSONArray(c.gateways.map { JSONObject().put("id", it.id).put("name", it.name).put("base", it.base).put("role", OWNER).put(K_NOTIFY, it.notify) })
        prefs(context).edit().putString(PREFIX + uid, JSONObject().put(K_REV, c.rev).put(K_TTL, c.ttl).put(K_AT, c.at).put(K_GATEWAYS, gws).toString()).apply()
    }

    /** 作废本机清单: 自己增删改, 或网关回 401 时调, 下次用时重取。 */
    fun drop(context: Context) {
        Me.uid?.let { prefs(context).edit().remove(PREFIX + it).apply() }
    }

    /** 我的云 Agent 接入; force 是用户点了刷新, 带 rev 验一次。 */
    suspend fun gateways(context: Context, force: Boolean = false): List<CaGateway> = withContext(Dispatchers.IO) {
        val uid = Me.uid.orEmpty()
        val now = System.currentTimeMillis()
        val cached = if (uid.isEmpty()) null else read(context, uid)
        val d = if (force) (if (cached != null) Decision.REVALIDATE else Decision.FETCH) else decide(uid, cached, now)
        if (d == Decision.HIT && cached != null) return@withContext cached.gateways
        val headers = if (d == Decision.REVALIDATE && cached != null) mapOf(Api.HEADER_IF_NONE_MATCH to "W/\"${cached.rev}\"") else emptyMap()
        val r = Api.call(context, "GET", listOf(ApiPaths.PATH_CLOUD_AGENT_REGISTRY), headers = headers)
        if (r.notModified && cached != null) return@withContext cached.copy(at = now).also { write(context, uid, it) }.gateways
        val fresh = parse(r.body, now)
        if (fresh != null) {
            if (uid.isNotEmpty()) write(context, uid, fresh)
            return@withContext fresh.gateways
        }
        if (cached != null && r.error != null && (r.code == 0 || r.code >= SERVER_ERROR)) return@withContext cached.gateways
        throw CloudAgentApi.CaError(r.error ?: "云 Agent 接入清单读不出来", r.code, r.apiCode)
    }

    /** 管理页的健康: 直探网关公开的 <base>/api/v1/health; 直探不通才经 CF 探一次。 */
    suspend fun probe(context: Context, api: CloudAgentApi, g: CaGateway): CaGateway {
        val direct = withContext(Dispatchers.IO) {
            runCatching {
                val client = Net.client(context).newBuilder().callTimeout(HEALTH_MS, TimeUnit.MILLISECONDS).build()
                client.newCall(Request.Builder().url(g.base.trimEnd('/') + HEALTH_PATH).build()).execute().use { res ->
                    val v = runCatching { JSONObject(res.body?.string().orEmpty()).optString("version") }.getOrNull().orEmpty()
                    if (res.isSuccessful) g.copy(version = v.ifEmpty { null }, error = null, probed = true) else g.copy(error = "网关回 HTTP ${res.code}", probed = true)
                }
            }.getOrNull()
        }
        if (direct != null) return direct
        return runCatching { api.health(g.id) }.fold(
            { v -> if (v != null) g.copy(version = v, error = null, probed = true) else g.copy(error = "连不上", probed = true) },
            { e -> g.copy(error = e.message ?: "连不上", probed = true) },
        )
    }
}
