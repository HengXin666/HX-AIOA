package com.hengxin.aioa.ui

import org.json.JSONArray
import org.json.JSONObject

// GitHub 走势接口 (#142) 里的足迹: 走势图已由服务端界面画 (每日动态 overview.card #1259, 单仓库走势 repo.detail #1291), 这里只解析足迹

/** 足迹: 新建的仓库 (at 为创建时间, fork 带上游 parent) 或 star 的仓库 (at 为 star 时间)。 */
data class GhFootprint(
    val repo: String, val url: String, val at: Long, val description: String?, val private: Boolean, val stars: Int?,
    val fork: Boolean = false, val parent: String? = null,
)

data class GhTrend(
    val login: String,
    val created: List<GhFootprint>,
    val starred: List<GhFootprint>,
    val done: Boolean,
    val syncedAt: Long,
)

private fun objects(a: JSONArray?): List<JSONObject> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

private fun footprints(a: JSONArray?): List<GhFootprint> = objects(a).map {
    GhFootprint(
        it.optString("repo"), it.optString("url"), it.optLong("at"), it.optString("description").ifEmpty { null },
        it.optBoolean("private"), if (it.has("stars")) it.optInt("stars") else null,
        it.optBoolean("fork"), it.optString("parent").ifEmpty { null },
    )
}

fun parseTrend(o: JSONObject): GhTrend = GhTrend(
    o.optString("login"),
    footprints(o.optJSONArray("created")),
    footprints(o.optJSONArray("starred")),
    o.optJSONObject("backfill")?.optBoolean("done") ?: false,
    o.optLong("syncedAt"),
)

private const val DATE_MONTH_AT = 5

/** 足迹的时间: 今年写 "11-26", 往年写 "2025-11-26" (设备时区)。 */
fun footDate(at: Long, zone: java.time.ZoneId = java.time.ZoneId.systemDefault(), today: java.time.LocalDate = java.time.LocalDate.now(zone)): String {
    val d = java.time.Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
    return if (d.year == today.year) d.toString().drop(DATE_MONTH_AT) else d.toString()
}
