package com.hengxin.aioa.proto

// 信息流成流前的整理 (#853): 版本更新与指令更新 (#18843) 不进流, 同一条的历次走势按时刻并成一条长走势, 同题只留最新一次
object FeedStream {
    private const val MAX_POINTS = 240
    private const val DAY_MS = 86_400_000L
    private const val MONTH_DAYS = 30
    private const val MIN_MONTHS = 2
    // 价格 "¥1.5" "1.5 万" 不算版本号
    private val VERSION = Regex("(?i)(^|[^\\w.¥$])v?\\d+\\.\\d+(\\.\\d+)*(-?(alpha|beta|rc)\\d*)?(?![\\w.%万元块亿])")
    private val RELEASE_WORDS = Regex("(?i)发布|发版|更新|升级|新版|版本|上线|release|changelog|update")
    private val SELF_UPDATE = Regex("^\\s*(已更新到|已升级到|更新到|升级到|版本更新)")
    private val TITLE_NOISE = Regex("[\\s\\p{P}\\p{S}]+")

    // 指令更新 (#18843): 服务端以 "指令更新" 身份发的系统通知, 来源 id 固定, 同 protocol feed-flow.ts FEED_NOTICE_SOURCES
    private val NOTICE_SOURCES = setOf("system:guide")

    /** 系统通知来源 (指令更新) 的消息不进信息流 (同 Web feedIsNotice); 群聊里照常显示。 */
    fun isNotice(sourceId: String?): Boolean = sourceId != null && sourceId in NOTICE_SOURCES

    /** 版本更新: "已更新到 x", 或标题里既有版本号又说发布 / 更新。 */
    fun isRelease(title: String): Boolean =
        SELF_UPDATE.containsMatchIn(title) || (VERSION.containsMatchIn(title) && RELEASE_WORDS.containsMatchIn(title))

    /** 判重用的标题: 去掉空白与标点, 小写。 */
    fun titleKey(title: String): String = TITLE_NOISE.replace(title, "").lowercase()

    /**
     * 历次推送的走势并成一条 (新的在前): 有时刻的点按时刻合并, 同一时刻以新推送为准, 最多留最近 240 个点;
     * 标签, 币种, 参考线取最新一次。只有一次或都没时刻时原样返回最新那条。
     */
    fun merge(newestFirst: List<FeedSeries>): FeedSeries? {
        val head = newestFirst.firstOrNull() ?: return null
        if (newestFirst.size < 2) return head
        val points = LinkedHashMap<Long, Double>()
        for (s in newestFirst) {
            val ts = FeedDeep.times(s) ?: continue
            ts.forEachIndexed { i, t -> points.putIfAbsent(t, s.values[i]) }
        }
        if (points.size <= head.values.size) return head
        val sorted = points.entries.sortedBy { it.key }.takeLast(MAX_POINTS)
        return head.copy(values = sorted.map { it.value }, at = sorted.map { it.key }, from = null, to = null)
    }

    /** 走势跨度一句: "近 6 个月" "近 12 天"; 没有时刻是 null。 */
    fun spanText(s: FeedSeries): String? {
        val ts = FeedDeep.times(s) ?: return null
        val days = ((ts.last() - ts.first()) / DAY_MS).toInt()
        if (days < 1) return null
        val months = (days + MONTH_DAYS / 2) / MONTH_DAYS
        return if (months >= MIN_MONTHS) "近 $months 个月" else "近 $days 天"
    }
}
