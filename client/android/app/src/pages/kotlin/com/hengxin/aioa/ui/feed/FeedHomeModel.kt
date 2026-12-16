package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.proto.FeedVerdict

// 首屏编排 (切点 ui.feed.home 的安卓 core:, #732, 同协议 feed-home.ts): 打断卡置顶, 强关联按事分组, 其余进顺便看看;
// 与 Web 照同一份样例 protocol/fixtures/feed/home.json 的 expect 核对 (FeedHomeTest)

data class FeedHomeGroup(val goal: String, val kind: String, val items: List<FeedItem>, val fresh: Int, val verdict: FeedVerdict?, val latest: String, val note: String?) {
    /** 组头那一句: 父 Agent 的结论, 没有就是规则句 "新 2 条 · 判词 值得看 · 最新 标题" (同协议 feedHomeLine)。 */
    val line: String get() = note ?: listOfNotNull(if (fresh > 0) "新 $fresh 条" else null, verdict?.let { "判词 ${it.text}" }, "最新 $latest").joinToString(SEP)
}

data class FeedHome(val since: Long, val total: Int, val fresh: Int, val interrupts: List<FeedItem>, val groups: List<FeedHomeGroup>, val aside: List<FeedItem>) {
    /** 顶上一行的前半 (同协议 feedHomeSince)。 */
    fun sinceText(stamp: String): String = if (since > 0) "上次打开 $stamp 之后新增 $fresh 条" else "共 $total 条"

    /** 顶上一行的后半 (同协议 feedHomeCounts)。 */
    val counts: List<String> get() {
        val out = if (interrupts.isNotEmpty()) listOf("要你处理 ${interrupts.size}") else emptyList()
        if (groups.isEmpty()) return out
        return out + listOf("挂在你的事上 ${groups.sumOf { it.items.size }}", "顺便 ${aside.size}")
    }
}

private const val SEP = " · "
const val FEED_ASIDE_TITLE = "顺便看看"
const val FEED_ASIDE_PEEK = 3
fun feedAsideSub(n: Int): String = "和你的事没挂上, $n 条"

// 判词语气的轻重, 同协议 TONE_RANK
private val TONE_RANK = mapOf("danger" to 5, "warning" to 4, "success" to 3, "primary" to 2, "default" to 1, "muted" to 0)
private fun rank(v: FeedVerdict): Int = TONE_RANK[v.tone ?: "default"] ?: 1

/** 父 Agent 的结论: batches 按新到旧, 同一件事取最先遇到的 (最新)。 */
fun feedHeadsOf(batches: List<List<Pair<String, String>>>): Map<String, String> {
    val out = LinkedHashMap<String, String>()
    for (hs in batches) for ((g, t) in hs) out.putIfAbsent(g, t)
    return out
}

/** items 按新到旧 (信息流的顺序); 规则同协议 feedHome: 一条强关联都没有时 groups 为空, 界面退回平铺。 */
fun feedHome(items: List<FeedItem>, since: Long, heads: Map<String, String> = emptyMap(), relWrong: (String) -> Boolean = { false }): FeedHome {
    val interrupts = ArrayList<FeedItem>()
    val aside = ArrayList<FeedItem>()
    val by = LinkedHashMap<String, MutableList<FeedItem>>()
    for (it in items) {
        val rel = it.rel
        when {
            it.shape == FeedDeep.SHAPE_ALERT -> interrupts += it
            rel != null && rel.strong && !relWrong(it.key) -> by.getOrPut("${rel.kind}:${rel.goal}") { ArrayList() } += it
            else -> aside += it
        }
    }
    val groups = by.values.map { list ->
        val rel = list.first().rel!!
        var latest = list.first()
        var verdict: FeedVerdict? = null
        for (it in list) {
            if (it.ts > latest.ts) latest = it
            it.verdict?.let { v -> if (verdict == null || rank(v) > rank(verdict!!)) verdict = v }
        }
        FeedHomeGroup(rel.goal, rel.kind, list, list.count { it.ts > since }, verdict, latest.title, heads[rel.goal])
    }.sortedWith(compareByDescending<FeedHomeGroup> { it.fresh }.thenByDescending { g -> g.items.maxOf { it.ts } }.thenBy { it.goal })
    return FeedHome(since, items.size, items.count { it.ts > since }, interrupts, groups, aside)
}

/** 上次打开 (同 Web core/feed-seen.ts): 存 prev 与 at, 离上次打开不到 [FEED_SEEN_SAME_MS] 算同一次; 第一次 prev = 0。 */
const val FEED_SEEN_SAME_MS = 5_000L
fun feedSeenNext(stored: Pair<Long, Long>?, now: Long): Pair<Long, Long> = when {
    stored == null -> 0L to now
    now - stored.second < FEED_SEEN_SAME_MS -> stored
    else -> stored.second to now
}
