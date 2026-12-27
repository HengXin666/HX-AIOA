package com.hengxin.aioa.ui.overview

import android.content.Context
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.Net
import com.hengxin.aioa.kit.BotRow
import com.hengxin.aioa.kit.DirectState
import com.hengxin.aioa.kit.DirectStatus
import com.hengxin.aioa.kit.OvHost
import com.hengxin.aioa.kit.OvWho
import com.hengxin.aioa.kit.applyDiff
import com.hengxin.aioa.kit.routeOrder
import com.hengxin.aioa.kit.sortRows
import com.hengxin.aioa.kit.sseParse
import com.hengxin.aioa.proto.ApiPaths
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

data class OvToken(val token: String, val exp: Long, val hosts: List<OvHost>, val who: Map<String, OvWho>? = null)

private const val PREFS = "overview"
private const val KEY_TOKEN = "token"
private const val KEY_SNAP = "snap"
private const val KEY_LAST = "last"
private const val PATH_OVERVIEW_TOKEN = ApiPaths.PATH_OVERVIEW_TOKEN
private const val RENEW_MS = 600_000L
private const val STALL_S = 70L
private const val BACKOFF_MIN_MS = 2_000L
private const val BACKOFF_MAX_MS = 60_000L

private fun time(s: String): Long = runCatching { java.time.OffsetDateTime.parse(s).toInstant().toEpochMilli() }.getOrDefault(0L)

fun parseRow(o: JSONObject): BotRow {
    val today = o.optJSONObject("today") ?: JSONObject()
    val segs = today.optJSONArray("segs") ?: JSONArray()
    // 前几天带了时段的也收进来 (#17938): 近 3h / 近 6h 跨过 0 点时照样画得出; 今日累计仍只按 today.ms
    val past = o.optJSONArray("days")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) }.filter { it.optString("day") != today.optString("day") } }.orEmpty()
        .flatMap { d -> d.optJSONArray("segs")?.let { s -> (0 until s.length()).mapNotNull { i -> s.optJSONArray(i)?.let { time(it.optString(0)) to time(it.optString(1)) } } }.orEmpty() }
    return BotRow(
        o.optString("id"), o.optString("label"), o.optString("agent"), o.optString("space"), o.optString("state", "quiet"), o.optInt("sessions", 1),
        o.optString("step"), o.optString("step_title"), o.optInt("attention"), o.optBoolean("running"), time(o.optString("last")),
        today.optLong("ms"), (past + (0 until segs.length()).mapNotNull { i -> segs.optJSONArray(i)?.let { time(it.optString(0)) to time(it.optString(1)) } }).sortedBy { it.first },
    )
}

private fun rowsOf(a: JSONArray?): List<BotRow> = if (a == null) emptyList() else (0 until a.length()).map { parseRow(a.getJSONObject(it)) }

private fun rowJson(r: BotRow): JSONObject = JSONObject().put("id", r.id).put("label", r.label).put("agent", r.agent).put("space", r.space).put("state", r.state)
    .put("sessions", r.sessions).put("step", r.step).put("step_title", r.stepTitle).put("attention", r.attention).put("running", r.running)
    .put("last", java.time.Instant.ofEpochMilli(r.last).toString())
    .put("today", JSONObject().put("ms", r.todayMs).put("segs", JSONArray(r.segs.map { JSONArray().put(java.time.Instant.ofEpochMilli(it.first).toString()).put(java.time.Instant.ofEpochMilli(it.second).toString()) })))

private fun tokenOf(o: JSONObject): OvToken {
    val hs = o.optJSONArray("hosts") ?: JSONArray()
    val w = o.optJSONObject("who")
    val who = w?.keys()?.asSequence()?.associateWith { k -> w.getJSONObject(k).let { OvWho(it.optString("grant"), it.optString("name")) } }
    return OvToken(o.getString("token"), o.getLong("exp"), (0 until hs.length()).map { hs.getJSONObject(it).let { h -> OvHost(h.getString("conn"), h.getString("name"), h.getString("base").trimEnd('/')) } }, who)
}

/** 总览只读令牌 (后台线程调用): 本机缓存到过期前 10 分钟, 否则向 Hub 换; 总览直连与 GitHub 直连 (#2074, `GithubDirect.kt`) 共用一把。 */
fun overviewToken(context: Context, force: Boolean = false): OvToken? {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val c = prefs.getString(KEY_TOKEN, null)?.let { runCatching { tokenOf(JSONObject(it)) }.getOrNull() }
    // 没有 who 的是 #1667 之前缓存的令牌: 换一次, 好拿到真名
    if (!force && c != null && c.who != null && c.exp - System.currentTimeMillis() > RENEW_MS) return c
    val r = Api.call(context, "GET", listOf(PATH_OVERVIEW_TOKEN))
    val body = r.body ?: return null
    if (r.error != null) return null
    prefs.edit().putString(KEY_TOKEN, body.toString()).apply()
    return tokenOf(body)
}

class DirectSource(private val context: Context) {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val _status = MutableStateFlow(cached())
    val status: StateFlow<DirectStatus> = _status
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    @Volatile private var call: okhttp3.Call? = null

    private fun cached(): DirectStatus = runCatching {
        val o = JSONObject(prefs.getString(KEY_SNAP, null) ?: return DirectStatus(DirectState.CONNECTING))
        val who = prefs.getString(KEY_TOKEN, null)?.let { t -> runCatching { tokenOf(JSONObject(t)).who }.getOrNull() } ?: emptyMap()
        DirectStatus(DirectState.CONNECTING, o.optString("host"), o.optLong("at"), rows = rowsOf(o.optJSONArray("rows")), who = who)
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

    private fun token(force: Boolean): OvToken? = overviewToken(context, force)

    private suspend fun loop() {
        var backoff = BACKOFF_MIN_MS
        while (scope.isActive) {
            val tok = runCatching { token(false) }.getOrNull()
            var err = "换不到只读令牌"
            tok?.who?.let { _status.value = _status.value.copy(who = it) }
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
                        _status.value = DirectStatus(DirectState.LIVE, h.name, at, rows = sorted, who = _status.value.who)
                        prefs.edit().putString(KEY_LAST, h.conn).putString(KEY_SNAP, JSONObject().put("at", at).put("host", h.name).put("rows", JSONArray(sorted.map(::rowJson))).toString()).apply()
                    }
                }
                if (got) "ok" else "${h.name}: 流断了"
            }
        }.getOrElse { e -> if (e.message == "expired") "expired" else if (got) "ok" else "${h.name}: ${e.message ?: "连不上"}" }
    }
}
