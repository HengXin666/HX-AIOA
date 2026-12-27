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

/** 同 protocol/src/v1/release-topics.json 的子类顺序 (#1498, 部署脚本算好写进 topic), ReleaseFileTest 逐项核对; 没有子类的归 RELEASE_TOPIC_FALLBACK。 */
const val RELEASE_TOPIC_FALLBACK = "综合"
val RELEASE_TOPICS: Map<String, List<String>> = mapOf(
    "群聊" to listOf("议题", "表情", "工作中与进度", "@ 与提醒", "图片与链接", "Agent 管理", "消息与输入"),
    "云 Agent" to listOf("工作区", "派活与调度", "回执与订阅", "知识库与引用", "额度与计量", "桥接与网关", "议题", "分组"),
    "插件" to listOf("番剧记录", "点子待办", "GitHub", "hxoa", "地铁", "市场与插件页"),
    RELEASE_AREA_OTHER to listOf("省资源与速度", "部署与发版", "Agent 与协作"),
)
// 亮点图只认 GitHub 图床, 跳转只认 https 与站内 #/ (同协议 releaseImgOk); 安卓只能打开 https 的跳转
private val IMG_HOST = Regex("""^https://(raw\.githubusercontent\.com/HengXin666/hxoa-assets/|github\.com/user-attachments/assets/|user-images\.githubusercontent\.com/)""")
private val HREF_OK = Regex("""^(https://|#/)""")

/** 大类 (#2076, 同协议 ReleaseClass): 更新 = 新功能, 修改 = 改已有的 (优化 / 修复 / 改进); 页面用文字色分大类, 小标签分种类。 */
enum class ReleaseClass(val label: String) { Update("更新"), Change("修改") }

/** 种类取自 PR 标题的提交类型, 标签同 Web RELEASE_KIND_LABEL (新增, 优化, 修复, 改进); cls 是它的大类 (同协议 releaseClassOf)。 */
enum class ReleaseKind(val key: String, val label: String) {
    Feat("feat", "新增"), Perf("perf", "优化"), Fix("fix", "修复"), Other("other", "改进");

    val cls: ReleaseClass get() = if (this == Feat) ReleaseClass.Update else ReleaseClass.Change

    companion object {
        fun of(key: String): ReleaseKind = entries.firstOrNull { it.key == key } ?: Other
    }
}

/** 一条: 功能区, 一句 "哪个功能 改了什么", 种类, PR 号, 合入时间 (ms); topic 子类, img 亮点图 (GitHub 图床), href 亮点跳转 (#1498)。 */
data class ReleaseItem(val area: String, val text: String, val kind: ReleaseKind, val pr: Int, val at: Long, val topic: String? = null, val img: String? = null, val href: String? = null) {
    val url: String get() = "$PR_URL$pr"
    val star: Boolean get() = img != null || href != null
    /** 安卓能直接打开的跳转 (站内 #/ 是 Web 的地址, 安卓不给)。 */
    val openUrl: String? get() = href?.takeIf { it.startsWith("https://") }
}

/** 一层的 更新 / 修改 条数 (同协议 ReleaseTally)。 */
data class ReleaseTally(val update: Int, val change: Int) {
    companion object {
        fun of(items: List<ReleaseItem>): ReleaseTally = ReleaseTally(items.count { it.kind.cls == ReleaseClass.Update }, items.count { it.kind.cls == ReleaseClass.Change })
    }
}
data class ReleaseTopicGroup(val topic: String, val items: List<ReleaseItem>) { val tally: ReleaseTally get() = ReleaseTally.of(items) }
data class ReleaseAreaGroup(val area: String, val topics: List<ReleaseTopicGroup>) { val tally: ReleaseTally get() = ReleaseTally.of(topics.flatMap { it.items }) }

/** 一版的树 (#1498 #2076, 同协议 releaseGrouped): 功能区 → 子类 (表顺序, 综合 在最后) → 条目, 先更新后修改, 同大类 PR 号从小到大。 */
fun releaseGrouped(items: List<ReleaseItem>): List<ReleaseAreaGroup> {
    val areaRank = { a: String -> RELEASE_AREAS.indexOf(a).let { if (it < 0) RELEASE_AREAS.size else it } }
    return items.groupBy { it.area }.toList().sortedBy { (a, _) -> areaRank(a) }.map { (area, xs) ->
        val order = RELEASE_TOPICS[area].orEmpty()
        val topicOf = { x: ReleaseItem -> x.topic?.takeIf { it in order } ?: RELEASE_TOPIC_FALLBACK }
        val topics = xs.groupBy(topicOf).toList().sortedBy { (t, _) -> order.indexOf(t).let { if (it < 0) order.size else it } }.map { (t, ts) ->
            ReleaseTopicGroup(t, ts.sortedWith(compareBy({ it.kind.cls.ordinal }, { it.pr })))
        }
        ReleaseAreaGroup(area, topics)
    }
}

/** 更新页筛选 (#1498 #2076, 同 Web ReleaseFilter): 更新 / 修改 (null 为全部), 功能区 (null 为全部), 只看亮点。 */
data class ReleaseFilter(val cls: ReleaseClass? = null, val area: String? = null, val star: Boolean = false) {
    fun pass(x: ReleaseItem): Boolean = (cls == null || x.kind.cls == cls) && (area == null || x.area == area) && (!star || x.star)
}

/** 筛过的版本, 空版本去掉。 */
fun filterVersions(versions: List<ReleaseVersion>, f: ReleaseFilter): List<ReleaseVersion> =
    versions.mapNotNull { v -> v.items.filter(f::pass).takeIf { it.isNotEmpty() }?.let { v.copy(items = it) } }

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
    val topic = o.optString("topic").takeIf { RELEASE_TOPICS[area]?.contains(it) == true }
    val img = o.optString("img").takeIf { IMG_HOST.containsMatchIn(it) }
    val href = o.optString("href").takeIf { HREF_OK.containsMatchIn(it) }
    return ReleaseItem(area, text, ReleaseKind.of(o.optString("kind")), pr, at, topic, img, href)
}

/** release-notes.json 正文 -> 全部版本 (新到旧); 坏文件与旧格式 ({ items }) 当空。 */
fun parseReleaseNotes(raw: String): List<ReleaseVersion> {
    val versions = runCatching { JSONObject(raw).optJSONArray("versions") }.getOrNull() ?: return emptyList()
    return (0 until versions.length()).mapNotNull { i ->
        val v = versions.optJSONObject(i) ?: return@mapNotNull null
        val version = v.optString("version").ifEmpty { return@mapNotNull null }
        val day = v.optString("day").takeIf { DAY.matches(it) } ?: return@mapNotNull null
        val arr = v.optJSONArray("items") ?: JSONArray()
        // 同一版同 PR 同功能区同一句只留一条 (#1498, 同协议 parseReleaseFile)
        val items = (0 until arr.length()).mapNotNull { itemOf(arr.optJSONObject(it)) }.distinctBy { Triple(it.pr, it.area, it.text) }
        if (items.isEmpty()) null else ReleaseVersion(version, day, items.maxOf { it.at }, items)
    }.sortedByDescending { it.at }
}

private val DAY = Regex("""\d{4}-\d{2}-\d{2}""")
