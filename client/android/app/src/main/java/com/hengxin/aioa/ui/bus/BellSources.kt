package com.hengxin.aioa.ui.bus

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.Fetched
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.proto.StripCf
import com.hengxin.aioa.proto.StripGithub
import com.hengxin.aioa.proto.StripHost
import com.hengxin.aioa.proto.StripMetric
import com.hengxin.aioa.proto.StripMount
import com.hengxin.aioa.proto.StripPage
import com.hengxin.aioa.proto.StripQuota
import com.hengxin.aioa.proto.StripSpace
import com.hengxin.aioa.proto.StripSpaceData
import com.hengxin.aioa.proto.StripValue
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import com.hengxin.aioa.ui.pview.SLOT_APP_PAGE
import com.hengxin.aioa.ui.pview.SlotJson
import com.hengxin.aioa.ui.pview.slotBatchQuery
import com.hengxin.aioa.ui.settings.PluginClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

// 铃铛数据道 (#431) 的来源: 弹层打开时把每个来源已有的接口各取一次 (同 Web use-data-strip.ts), 不新增服务端接口; 指标与 CF 只给主人
private const val METRICS_LATEST_PATH = "api/v1/metrics/latest"
private const val CF_USAGE_PATH = "api/v1/cf/usage"
private const val GITHUB_DAYS = 14
private const val MS_PER_MIN = 60_000
private const val K_VALUES = "values"

/** 除主机与推送事件外的来源 (主机由 hosts 帧常驻, 事件由总览给); 没取到的是 busy。 */
data class StripSources(
    val metrics: Map<String, StripMetric> = emptyMap(),
    val cf: Fetched<StripCf>? = null,
    val github: Fetched<StripGithub> = Fetched.busy(),
    val spaces: Map<String, Fetched<StripSpaceData>> = emptyMap(),
    val pages: List<StripPage>? = null,
)

fun HostCard.strip() = StripHost(subject, online, seen, hostname, last?.ts, last?.values.orEmpty(), avail)

private fun <T> fetched(r: ApiReply, parse: (JSONObject) -> T): Fetched<T> =
    r.body?.let { b -> runCatching { Fetched(parse(b)) }.getOrElse { Fetched(error = it.message ?: "解析失败") } } ?: Fetched(error = r.error, status = r.code)

private fun JSONArray?.objects(): List<JSONObject> = this?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()

private fun JSONObject?.doubles(): Map<String, Double> = this?.keys()?.asSequence()?.associateWith { optDouble(it) }.orEmpty()

private fun JSONObject?.strings(): Map<String, String> = this?.keys()?.asSequence()?.associateWith { optString(it) }.orEmpty()

private fun JSONObject.long(k: String): Long? = optLong(k).takeIf { it > 0 }

private fun metrics(b: JSONObject): Map<String, StripMetric> {
    val all = b.optJSONObject("metrics") ?: return emptyMap()
    return all.keys().asSequence().associateWith { s -> all.getJSONObject(s).let { m -> StripMetric(m.optLong("ts"), m.optJSONObject(K_VALUES).doubles(), m.optJSONObject("units").strings()) } }
}

private fun cf(b: JSONObject) = StripCf(
    b.optBoolean("configured"), b.long("at"),
    b.optJSONArray("items").objects().map { StripQuota(it.optString("label"), it.optDouble("used", 0.0), it.optDouble("limit", 0.0)) },
)

private fun github(b: JSONObject) = StripGithub(
    b.optString("login").ifEmpty { null }, b.optJSONArray("days").objects().map { it.optInt("commits") }, b.optInt("openPrs"), b.optInt("streak"), b.long("syncedAt"),
)

private fun spaceData(b: JSONObject) = StripSpaceData(
    b.optJSONArray(K_VALUES).objects().map { StripValue(it.optString("subject"), it.optString("field"), it.optDouble("value"), it.optLong("ts"), it.optString("unit").ifEmpty { null }) },
    b.optJSONArray("events").objects().map { it.optLong("ts") },
)

private fun pages(r: ApiReply): List<StripPage> {
    val body = r.body ?: return emptyList()
    return SlotJson.items(body).map { m -> StripPage(StripMount(m.id, m.plugin, m.view, m.title, m.icon), Fetched(m.seed, m.error)) }
}

private fun get(context: Context, path: String, vararg segs: String, query: Map<String, String> = emptyMap()) = Api.call(context, "GET", listOf(path) + segs, query = query)

/** spaces 只取没隐藏的; on 为假 (弹层关着, 或在项目里) 时什么都不取。 */
@Composable
fun rememberStripSources(on: Boolean, spaces: List<Space>): State<StripSources> {
    val context = LocalContext.current.applicationContext
    val ids = spaces.filter { !it.layout.hidden }.map { it.id }
    return produceState(StripSources(), on, ids) {
        if (!on) return@produceState
        val owner = Auth.load(context)?.role == ROLE_OWNER
        value = StripSources(cf = if (owner) Fetched.busy() else null, spaces = ids.associateWith { Fetched.busy() })
        suspend fun io(block: () -> ApiReply) = withContext(Dispatchers.IO) { block() }
        coroutineScope {
            if (owner) {
                launch { io { get(context, METRICS_LATEST_PATH) }.body?.let { b -> value = value.copy(metrics = runCatching { metrics(b) }.getOrDefault(emptyMap())) } }
                launch { val r = fetched(io { get(context, CF_USAGE_PATH) }, ::cf); value = value.copy(cf = r) }
            }
            launch {
                val tz = java.util.TimeZone.getDefault().getOffset(System.currentTimeMillis()) / MS_PER_MIN
                val r = fetched(io { get(context, Constants.GITHUB_DAILY_PATH, query = mapOf("days" to GITHUB_DAYS.toString(), "tz" to tz.toString())) }, ::github)
                value = value.copy(github = r)
            }
            ids.forEach { id -> launch { val r = fetched(io { get(context, Constants.SPACES_PATH, id, "data") }, ::spaceData); value = value.copy(spaces = value.spaces + (id to r)) } }
            launch {
                val r = io { get(context, Constants.PLUGIN_SLOT_API, SLOT_APP_PAGE, query = slotBatchQuery(PluginClient.query(context))) }
                value = value.copy(pages = pages(r))
            }
        }
    }
}
