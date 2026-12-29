package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 云 Agent 原始记录 (#2120 三, 切点 ui.cloudagent.convo.raw, 同 Web RawLog.tsx): 解码 messages?raw=1 的一页, 往前翻接到已有的前面并按 id 去重。
// 服务端旧版不给 raw 时 hasRaw 为假, 只出 解析后

data class CaRawRow(val id: String, val role: String, val at: Long, val parsed: String, val raw: String?, val hidden: Boolean)
data class CaRawLog(val rows: List<CaRawRow>, val next: String?, val more: Boolean, val hasRaw: Boolean)

object CaRawLogs {
    const val TITLE = "原始记录"
    const val SIDE_RAW = "网关原文"
    const val SIDE_PARSED = "解析后"
    val SIDES = listOf(SIDE_RAW, SIDE_PARSED)
    const val NO_RAW = "这台服务端还不给网关原文, 只能看解析后的"
    const val EMPTY = "这段对话还没有消息"
    const val MORE = "加载更早"
    const val COPY_ALL = "复制全部 JSON"
    const val FAIL = "原始记录取不到"
    const val QUERY = "raw"
    private const val HIDDEN = " · (对话页不画)"
    private const val INDENT = 2
    private val CURSOR = Regex("^[A-Za-z0-9_-]{1,512}$")

    private fun pretty(v: Any?): String = when (v) {
        is JSONObject -> v.toString(INDENT)
        is JSONArray -> v.toString(INDENT)
        null, JSONObject.NULL -> "null"
        is String -> JSONObject.quote(v)
        else -> v.toString()
    }

    /** 对话页不画的: 没正文, 没块, 没附件 (同 Web hiddenInConvo) */
    fun hidden(m: JSONObject): Boolean =
        m.optString("text").isBlank() && (m.optJSONArray("blocks")?.length() ?: 0) == 0 && (m.optJSONArray("media")?.length() ?: 0) == 0

    /** 一页; have 给了就是往前翻的更早一页, 接到它前面 (同 Web joinPage) */
    fun page(o: JSONObject, have: CaRawLog? = null): CaRawLog {
        val msgs = o.optJSONArray("messages") ?: JSONArray()
        val raw = o.optJSONArray(QUERY)
        val rows = (0 until msgs.length()).mapNotNull { i ->
            msgs.optJSONObject(i)?.let { m -> CaRawRow(m.optString("id"), m.optString("role"), m.optLong("createdAt"), pretty(m), raw?.let { pretty(it.opt(i)) }, hidden(m)) }
        }
        val next = (o.opt("nextBefore") as? String)?.takeIf { CURSOR.matches(it) }
        val seen = have?.rows.orEmpty().map { it.id }.toSet()
        return CaRawLog(if (have != null) rows.filter { it.id !in seen } + have.rows else rows, next, o.opt("hasMore") == true && next != null, raw != null)
    }

    fun text(r: CaRawRow, raw: Boolean): String = if (raw) r.raw ?: "null" else r.parsed

    /** 复制全部: 当前这一侧整份 JSON 数组 */
    fun all(log: CaRawLog, raw: Boolean): String = log.rows.joinToString(",\n", "[\n", "\n]") { text(it, raw) }

    fun meta(r: CaRawRow, time: String): String = "$time · ${r.role} · ${r.id}" + if (r.hidden) HIDDEN else ""
}
