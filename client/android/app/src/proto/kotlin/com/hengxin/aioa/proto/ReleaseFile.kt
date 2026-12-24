package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.time.OffsetDateTime

// 更新动态 (#1150): 读 Web 同一份 /release-notes.json (协议 release-notes.ts 的 ReleaseFile, 部署时由合入 PR 的更新说明生成), 不另维护;
// 规则同协议 parseReleaseFile + Web releaseNotes: 只留给安卓的条目, 认不出的跳过, 功能区不在表里归 其他, 版本新到旧
const val RELEASE_NOTES_PATH = "release-notes.json"
const val RELEASE_AREA_OTHER = "其他"
private const val SIDE_WEB = "web"
private const val PR_URL = "https://github.com/HengXin666/HX-AIOA/pull/"

/** 同 protocol/src/v1/release-areas.json 的 areas (顺序就是版内分组的顺序), ReleaseFileTest 逐项核对。 */
val RELEASE_AREAS = listOf("群聊", "云 Agent", "本地 Agent", "信息流", "总览", "项目与待办", "插件", "主机与终端", "文件与网盘", "邮件", "外观", "账号与设置", "安卓", RELEASE_AREA_OTHER)

/** 种类取自 PR 标题的提交类型, 标签同 Web RELEASE_KIND_LABEL。 */
enum class ReleaseKind(val key: String, val label: String) {
    Feat("feat", "新功能"), Fix("fix", "修复"), Perf("perf", "优化"), Other("other", "改进");

    companion object {
        fun of(key: String): ReleaseKind = entries.firstOrNull { it.key == key } ?: Other
    }
}

/** 一条: 功能区, 一句 "哪个功能 改了什么", 种类, PR 号, 合入时间 (ms)。 */
data class ReleaseItem(val area: String, val text: String, val kind: ReleaseKind, val pr: Int, val at: Long) {
    val url: String get() = "$PR_URL$pr"
}

/** 一版: 日期版本号 (2026.12.19), 合入日 YYYY-MM-DD (UTC+8), 最晚合入时间, 条目。 */
data class ReleaseVersion(val version: String, val day: String, val at: Long, val items: List<ReleaseItem>) {
    val label: String get() = "v$version"
    /** 月份目录的组名, 同 Web 更新页 "2026 年 12 月"。 */
    val month: String get() = "${day.take(4).toInt()} 年 ${day.substring(5, 7).toInt()} 月"
    val dayOfMonth: Int get() = day.substring(8, 10).toInt()
    /** 块内按功能区分组 (RELEASE_AREAS 的顺序, 认不出的在最后), 组内保持原顺序。 */
    val byArea: List<Pair<String, List<ReleaseItem>>>
        get() = items.groupBy { it.area }.toList().sortedBy { (a, _) -> RELEASE_AREAS.indexOf(a).let { if (it < 0) RELEASE_AREAS.size else it } }
}

private fun mergedAt(s: String): Long? = runCatching { OffsetDateTime.parse(s).toInstant().toEpochMilli() }.getOrNull()

private fun itemOf(o: JSONObject?): ReleaseItem? {
    o ?: return null
    if (o.optString("side") == SIDE_WEB) return null
    val text = o.optString("text").trim().ifEmpty { return null }
    val pr = (o.opt("pr") as? Number)?.toInt() ?: return null
    val at = mergedAt(o.optString("merged")) ?: return null
    val area = o.optString("area").takeIf { it in RELEASE_AREAS } ?: RELEASE_AREA_OTHER
    return ReleaseItem(area, text, ReleaseKind.of(o.optString("kind")), pr, at)
}

/** release-notes.json 正文 -> 全部版本 (新到旧); 坏文件与旧格式 ({ items }) 当空。 */
fun parseReleaseNotes(raw: String): List<ReleaseVersion> {
    val versions = runCatching { JSONObject(raw).optJSONArray("versions") }.getOrNull() ?: return emptyList()
    return (0 until versions.length()).mapNotNull { i ->
        val v = versions.optJSONObject(i) ?: return@mapNotNull null
        val version = v.optString("version").ifEmpty { return@mapNotNull null }
        val day = v.optString("day").takeIf { DAY.matches(it) } ?: return@mapNotNull null
        val arr = v.optJSONArray("items") ?: JSONArray()
        val items = (0 until arr.length()).mapNotNull { itemOf(arr.optJSONObject(it)) }
        if (items.isEmpty()) null else ReleaseVersion(version, day, items.maxOf { it.at }, items)
    }.sortedByDescending { it.at }
}

private val DAY = Regex("""\d{4}-\d{2}-\d{2}""")
