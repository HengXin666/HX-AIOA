package com.hengxin.aioa.ui.overview

import android.content.Context
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.Net
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.random.Random

// 直连数据源 (#1115 P6, 同 Web core/direct-source.ts 口径): 带 Hub 签的只读令牌直连 hxoad 的 /v1/overview/stream (SSE), 不经 Worker / DO。
// 令牌每台设备每天向 Hub 换一次 (缓存到过期前 10 分钟); 路线 上次成功 → 令牌顺序; 失败抖动退避 2 秒到 60 秒; 70 秒没字节当断;
// 打开先画缓存的上次快照; 连不上显示离线与快照时刻, 绝不自动退回 Hub 轮询; 页面不在前台时断开。

data class OvHost(val conn: String, val name: String, val base: String)
data class OvToken(val token: String, val exp: Long, val hosts: List<OvHost>)
data class BotRow(
    val id: String, val label: String, val agent: String, val space: String, val state: String, val sessions: Int,
    val step: String, val stepTitle: String, val attention: Int, val running: Boolean, val last: Long,
    val todayMs: Long, val segs: List<Pair<Long, Long>>,
)
enum class DirectState { CONNECTING, LIVE, OFFLINE, NOKEY, NOHOST }
data class DirectStatus(val state: DirectState, val host: String = "", val at: Long = 0, val error: String = "", val rows: List<BotRow> = emptyList())

private const val PREFS = "overview"
private const val KEY_TOKEN = "token"
private const val KEY_SNAP = "snap"
private const val KEY_LAST = "last"
private const val PATH_OVERVIEW_TOKEN = "api/v1/overview/token"
private const val RENEW_MS = 600_000L
private const val STALL_S = 70L
private const val BACKOFF_MIN_MS = 2_000L
private const val BACKOFF_MAX_MS = 60_000L
private const val DAY_MS = 86_400_000L
private const val BJ_OFFSET_MS = 8 * 3_600_000L
private val STATE_RANK = mapOf("working" to 0, "idle" to 1, "quiet" to 2)

/** SSE 文本切成事件, 返回没完的半截 (ping 注释不出事件)。 */
fun sseParse(buf: String, on: (String, String) -> Unit): String {
    var rest = buf
    while (true) {
        val i = rest.indexOf("\n\n")
        if (i < 0) return rest
        val block = rest.substring(0, i)
        rest = rest.substring(i + 2)
        var ev = "message"
        val data = mutableListOf<String>()
        block.split("\n").forEach { l ->
            if (l.startsWith("event: ")) ev = l.substring(7) else if (l.startsWith("data: ")) data += l.substring(6)
        }
        if (data.isNotEmpty()) on(ev, data.joinToString("\n"))
    }
}

/** 变了的行替换或加上, gone 的删掉。 */
fun applyDiff(rows: List<BotRow>, changed: List<BotRow>, gone: List<String>): List<BotRow> {
    val m = LinkedHashMap<String, BotRow>()
    rows.forEach { m[it.id] = it }
    gone.forEach { m.remove(it) }
    changed.forEach { m[it.id] = it }
    return m.values.toList()
}

fun routeOrder(hosts: List<OvHost>, last: String?): List<OvHost> {
    val i = hosts.indexOfFirst { it.conn == last }
    return if (i <= 0) hosts else listOf(hosts[i]) + hosts.filterIndexed { j, _ -> j != i }
}

fun sortRows(rows: List<BotRow>): List<BotRow> =
    rows.sortedWith(compareByDescending<BotRow> { it.attention > 0 }.thenBy { STATE_RANK[it.state] ?: 3 }.thenByDescending { it.last })

/** 北京时间当天 0 点。 */
fun bjDayStart(t: Long): Long = Math.floorDiv(t + BJ_OFFSET_MS, DAY_MS) * DAY_MS - BJ_OFFSET_MS

/** 今日累计: 命令在跑时最后一段延到现在 (本地走), 离线时 now 给快照时刻。 */
fun todayMs(r: BotRow, now: Long): Long {
    val lastEnd = r.segs.lastOrNull()?.second ?: 0L
    return r.todayMs + if (r.running && lastEnd > 0 && now > lastEnd) now - lastEnd else 0L
}

fun dur(ms: Long): String {
    val m = ms / 60_000
    return if (m < 60) "$m 分钟" else "${m / 60} 小时 ${m % 60} 分"
}

private fun time(s: String): Long = runCatching { java.time.OffsetDateTime.parse(s).toInstant().toEpochMilli() }.getOrDefault(0L)

fun parseRow(o: JSONObject): BotRow {
    val today = o.optJSONObject("today") ?: JSONObject()
    val segs = today.optJSONArray("segs") ?: JSONArray()
    return BotRow(
        o.optString("id"), o.optString("label"), o.optString("agent"), o.optString("space"), o.optString("state", "quiet"), o.optInt("sessions", 1),
        o.optString("step"), o.optString("step_title"), o.optInt("attention"), o.optBoolean("running"), time(o.optString("last")),
        today.optLong("ms"), (0 until segs.length()).mapNotNull { i -> segs.optJSONArray(i)?.let { time(it.optString(0)) to time(it.optString(1)) } },
    )
}

private fun rowsOf(a: JSONArray?): List<BotRow> = if (a == null) emptyList() else (0 until a.length()).map { parseRow(a.getJSONObject(it)) }

private fun rowJson(r: BotRow): JSONObject = JSONObject().put("id", r.id).put("label", r.label).put("agent", r.agent).put("space", r.space).put("state", r.state)
    .put("sessions", r.sessions).put("step", r.step).put("step_title", r.stepTitle).put("attention", r.attention).put("running", r.running)
    .put("last", java.time.Instant.ofEpochMilli(r.last).toString())
    .put("today", JSONObject().put("ms", r.todayMs).put("segs", JSONArray(r.segs.map { JSONArray().put(java.time.Instant.ofEpochMilli(it.first).toString()).put(java.time.Instant.ofEpochMilli(it.second).toString()) })))

class DirectSource(private val context: Context) {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val _status = MutableStateFlow(cached())
    val status: StateFlow<DirectStatus> = _status
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    @Volatile private var call: okhttp3.Call? = null

    private fun cached(): DirectStatus = runCatching {
        val o = JSONObject(prefs.getString(KEY_SNAP, null) ?: return DirectStatus(DirectState.CONNECTING))
        DirectStatus(DirectState.CONNECTING, o.optString("host"), o.optLong("at"), rows = rowsOf(o.optJSONArray("rows")))
    }.getOrDefault(DirectStatus(DirectState.CONNECTING))

    fun start() {
        if (job?.isActive == true) return
        job = scope.launch { loop() }
    }

    fun stop() {
        job?.cancel()
        call?.cancel()
        job = null
    }

    private fun token(force: Boolean): OvToken? {
        val c = prefs.getString(KEY_TOKEN, null)?.let { runCatching { tokenOf(JSONObject(it)) }.getOrNull() }
        if (!force && c != null && c.exp - System.currentTimeMillis() > RENEW_MS) return c
        val r = Api.call(context, "GET", listOf(PATH_OVERVIEW_TOKEN))
        val body = r.body ?: return null
        if (r.error != null) return null
        prefs.edit().putString(KEY_TOKEN, body.toString()).apply()
        return tokenOf(body)
    }

    private fun tokenOf(o: JSONObject): OvToken {
        val hs = o.optJSONArray("hosts") ?: JSONArray()
        return OvToken(o.getString("token"), o.getLong("exp"), (0 until hs.length()).map { hs.getJSONObject(it).let { h -> OvHost(h.getString("conn"), h.getString("name"), h.getString("base").trimEnd('/')) } })
    }

    private suspend fun loop() {
        var backoff = BACKOFF_MIN_MS
        while (scope.isActive) {
            val tok = runCatching { token(false) }.getOrNull()
            var err = "换不到只读令牌"
            if (tok != null && tok.hosts.isEmpty()) {
                _status.value = _status.value.copy(state = DirectState.NOHOST, error = "还没有能直连的主机")
            } else if (tok != null) {
                for (h in routeOrder(tok.hosts, prefs.getString(KEY_LAST, null))) {
                    val r = stream(h, tok.token)
                    if (r == "expired") { runCatching { token(true) }; err = ""; break }
                    if (r == "ok") { backoff = BACKOFF_MIN_MS; err = "${h.name} 断开, 重连中"; break }
                    err = r
                }
            }
            if (err.isEmpty()) continue
            if (_status.value.state != DirectState.NOHOST && _status.value.state != DirectState.NOKEY) _status.value = _status.value.copy(state = DirectState.OFFLINE, error = err)
            delay((backoff * (0.75 + Random.nextDouble() / 2)).toLong())
            backoff = minOf(BACKOFF_MAX_MS, backoff * 2)
        }
    }

    /** 连一台; 读到首帧算 live。返回 "ok" (连过后断了), "expired", 或错误文字。 */
    private fun stream(h: OvHost, token: String): String {
        val client = Net.base.newBuilder().readTimeout(STALL_S, TimeUnit.SECONDS).build()
        val req = Request.Builder().url("${h.base}/v1/overview/stream").header("Authorization", "Bearer $token").build()
        var got = false
        return runCatching {
            val c = client.newCall(req).also { call = it }
            c.execute().use { res ->
                if (res.code == 401) return if ((res.body?.string() ?: "").contains("过期")) "expired" else "${h.name}: 令牌被拒"
                if (res.code == 503) { _status.value = _status.value.copy(state = DirectState.NOKEY); return "${h.name}: 还没登记总览公钥" }
                if (!res.isSuccessful) return "${h.name}: HTTP ${res.code}"
                val src = res.body?.source() ?: return "${h.name}: 没有正文"
                var buf = ""
                while (!src.exhausted()) {
                    buf = sseParse(buf + (src.readUtf8Line() ?: break) + "\n") { ev, data ->
                        if (ev == "expired") throw IllegalStateException("expired")
                        val d = JSONObject(data)
                        val rows = if (ev == "snap") rowsOf(d.optJSONArray("rows")) else applyDiff(_status.value.rows, rowsOf(d.optJSONArray("rows")), (d.optJSONArray("gone") ?: JSONArray()).let { g -> (0 until g.length()).map { g.getString(it) } })
                        got = true
                        val at = System.currentTimeMillis()
                        val sorted = sortRows(rows)
                        _status.value = DirectStatus(DirectState.LIVE, h.name, at, rows = sorted)
                        prefs.edit().putString(KEY_LAST, h.conn).putString(KEY_SNAP, JSONObject().put("at", at).put("host", h.name).put("rows", JSONArray(sorted.map(::rowJson))).toString()).apply()
                    }
                }
                if (got) "ok" else "${h.name}: 流断了"
            }
        }.getOrElse { e -> if (e.message == "expired") "expired" else if (got) "ok" else "${h.name}: ${e.message ?: "连不上"}" }
    }
}
