package com.hengxin.aioa.ui.mmb

import java.util.Locale

// 慢慢买比价看板的客户端模型, 对应 protocol/src/v1/plugin-mmb.ts (插件 hengxin666.mmb 的 watch / snap / run 集合)

/** 一条报价: 价格, 商城, 店铺, 标题, 跳转链接。 */
data class MmbOffer(val p: Double, val mall: String, val shop: String? = null, val title: String, val url: String? = null, val img: String? = null)

/** 一个监控项; must / not 是标题里必须有 / 不能有的词, target 是到价线。 */
data class MmbWatch(
    val id: String,
    val title: String,
    val kw: String,
    val cat: String? = null,
    val min: Double? = null,
    val max: Double? = null,
    val must: List<String> = emptyList(),
    val not: List<String> = emptyList(),
    val target: Double? = null,
    val on: Boolean = true,
    val created: Long? = null,
)

/** 监控项的最新结果: prev 是上一次最低, low 是见过的最低, hist 是 (时刻, 最低价) 走势。 */
data class MmbSnap(
    val state: String,
    val at: Long,
    val best: MmbOffer? = null,
    val offers: List<MmbOffer> = emptyList(),
    val prev: Double? = null,
    val low: Double? = null,
    val lowAt: Long? = null,
    val hist: List<Pair<Long, Double>> = emptyList(),
    val err: String? = null,
)

/** 本账号这一轮采集的进度: 第 i 项 / 共 n 项, cur 是正在跑的监控项 id。 */
data class MmbRun(
    val state: String,
    val i: Int,
    val n: Int,
    val cur: String? = null,
    val started: Long = 0,
    val at: Long = 0,
    val next: Long? = null,
    val err: String? = null,
)

/** 列表的一行: 监控项 + 它的最新结果 (还没采过为 null)。 */
data class MmbRow(val watch: MmbWatch, val snap: MmbSnap?) {
    val price: Double? get() = snap?.best?.p
    val hit: Boolean get() {
        val p = price ?: return false
        val t = watch.target ?: return false
        return p <= t
    }
    val dropped: Boolean get() {
        val p = price ?: return false
        val before = snap?.prev ?: return false
        return p < before
    }
    /** 相对上一次最低的变化比例, 降为正; 没有可比的为 0。 */
    val dropRatio: Double get() {
        val p = price ?: return 0.0
        val before = snap?.prev?.takeIf { it > 0 } ?: return 0.0
        return (before - p) / before
    }
}

object Mmb {
    const val STATE_OK = "ok"
    const val STATE_NO_MATCH = "no_match"
    const val STATE_ERROR = "error"
    const val RUN_IDLE = "idle"
    const val RUN_RUNNING = "running"
    const val RUN_ERROR = "error"
    const val MAX_TEXT = 80
    const val MAX_WORD = 20
    const val MAX_WORDS = 10
    const val MAX_OFFERS = 5
    const val ID_PREFIX = "w-"
    const val ID_RADIX = 36
    // run.at 超过这么久没动, 采集器多半停了
    const val STALE_MS = 2 * 60 * 60 * 1000L
    const val SEC_MS = 1000L
    private const val MIN_S = 60L
    private const val HOUR_S = 3600L
    private const val DAY_S = 86_400L
    val CATS: List<Pair<String, String>> = listOf(
        "phone" to "手机", "ssd" to "固态", "ram" to "内存", "hdd" to "硬盘", "gpu" to "显卡", "cpu" to "处理器", "other" to "其他",
    )
    private val CAT_LABEL = CATS.toMap()
    private val SPLIT = Regex("[\\s,;\uFF0C\u3001\uFF1B]+")

    fun catLabel(cat: String?): String? = cat?.let { CAT_LABEL[it] ?: it }

    fun newId(now: Long): String = ID_PREFIX + now.toString(ID_RADIX)

    /** 输入框里的词: 空格, 逗号, 顿号, 分号 (含全角) 都算分隔。 */
    fun words(s: String): List<String> = s.split(SPLIT).map { it.trim() }.filter { it.isNotEmpty() }

    /** 价格输入: 空为 null; 不是数字返回 NaN, 交给校验报错。 */
    fun price(s: String): Double? = s.trim().ifEmpty { null }?.let { it.toDoubleOrNull() ?: Double.NaN }

    private fun text(v: String?, max: Int = MAX_TEXT) = v != null && v.trim().isNotEmpty() && v.length <= max
    private fun okPrice(v: Double?) = v == null || (v.isFinite() && v >= 0)
    private fun okWords(v: List<String>) = v.size <= MAX_WORDS && v.all { text(it, MAX_WORD) }

    /** 与协议 checkMmbWatch 一致, 返回错误文案或 null。 */
    fun check(w: MmbWatch): String? = when {
        !text(w.title) -> "名称必填, 最长 $MAX_TEXT 字"
        !text(w.kw) -> "搜索词必填, 最长 $MAX_TEXT 字"
        w.cat != null && w.cat !in CAT_LABEL -> "分类不对"
        !okPrice(w.min) || !okPrice(w.max) || !okPrice(w.target) -> "价格要是非负数"
        w.min != null && w.max != null && w.min > w.max -> "最低价不能高于最高价"
        !okWords(w.must) || !okWords(w.not) -> "关键词最多 $MAX_WORDS 个, 每个最长 $MAX_WORD 字"
        else -> null
    }

    /** 到价的在前, 再按降幅从大到小, 最后按名称。 */
    fun sort(rows: List<MmbRow>): List<MmbRow> =
        rows.sortedWith(compareBy<MmbRow> { if (it.hit) 0 else 1 }.thenByDescending { it.dropRatio }.thenBy { it.watch.title })

    /** 监控 N 项, 降价 X 项, 到价 Y 项。 */
    fun summary(rows: List<MmbRow>): Triple<Int, Int, Int> = Triple(rows.size, rows.count { it.dropped }, rows.count { it.hit })

    fun stale(run: MmbRun, now: Long): Boolean = run.at > 0 && now - run.at > STALE_MS

    fun yuan(p: Double): String =
        if (p == Math.floor(p) && !p.isInfinite()) "¥${p.toLong()}" else "¥" + String.format(Locale.ROOT, "%.2f", p)

    /** 价格输入框的初值: 整数不带小数。 */
    fun plain(p: Double?): String = p?.let { if (it == Math.floor(it)) it.toLong().toString() else it.toString() }.orEmpty()

    /** 相对现在的秒级描述: N 秒前 / N 分钟前 / N 小时前 / N 天前。 */
    fun agoText(ts: Long, now: Long): String {
        val s = ((now - ts) / SEC_MS).coerceAtLeast(0)
        return when {
            s < MIN_S -> "$s 秒前"
            s < HOUR_S -> "${s / MIN_S} 分钟前"
            s < DAY_S -> "${s / HOUR_S} 小时前"
            else -> "${s / DAY_S} 天前"
        }
    }

    /** 距离将来某刻: N 秒后 / N 分钟后 / ...; 已过显示 "即将开始"。 */
    fun untilText(ts: Long, now: Long): String {
        val s = (ts - now) / SEC_MS
        return when {
            s <= 0 -> "即将开始"
            s < MIN_S -> "$s 秒后"
            s < HOUR_S -> "${s / MIN_S} 分钟后"
            s < DAY_S -> "${s / HOUR_S} 小时后"
            else -> "${s / DAY_S} 天后"
        }
    }
}
