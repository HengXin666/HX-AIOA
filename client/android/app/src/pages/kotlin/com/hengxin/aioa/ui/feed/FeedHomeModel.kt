package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.proto.FeedVerdict

// 首屏编排 (切点 ui.feed.home 的安卓 core:, #732, 同协议 feed-home.ts): 打断卡置顶, 强关联按事分组, 其余进关系不大的;
// 顶上概览各格只算新到的, 加起来等于 "新增 N 条"; 刚标关联错了的原组留一格占位; 每组露前 [FEED_GROUP_PEEK] 张
// 与 Web 照同一份样例 protocol/fixtures/feed/home.json 的 expect 核对 (FeedHomeTest)

/** 组里的一格: 一张卡, 或这次打开里刚标了关联错了的一条留下的占位。 */
data class FeedHomeSlot(val it: FeedItem, val moved: Boolean)

data class FeedHomeGroup(val id: String, val goal: String, val kind: String, val items: List<FeedItem>, val slots: List<FeedHomeSlot>, val fresh: Int, val verdict: FeedVerdict?, val latest: String, val note: String?) {
    /** 组头那一句: 父 Agent 的结论, 没有就是规则句 "新 2 条 · 判词「值得看」 · 最新 标题" (同协议 feedHomeLine)。 */
    val line: String get() = note ?: listOfNotNull(if (fresh > 0) "新 $fresh 条" else null, verdict?.let { "判词「${it.text}」" }, "最新 $latest").joinToString(SEP)

    /** 露哪几格 (同协议 feedGroupPeek): open 时全部; 否则前 [FEED_GROUP_PEEK] 张卡, 占位都留在原处, rest 收成标题行。 */
    fun peek(open: Boolean): Pair<List<FeedHomeSlot>, List<FeedItem>> {
        if (open) return slots to emptyList()
        val shown = ArrayList<FeedHomeSlot>()
        val rest = ArrayList<FeedItem>()
        var n = 0
        for (s in slots) when {
            s.moved -> shown += s
            n++ < FEED_GROUP_PEEK -> shown += s
            else -> rest += s.it
        }
        return shown to rest
    }
}

/** 概览的一格 (同协议 FeedHomeChip): fresh 是新到的条数。 */
data class FeedHomeChip(val id: String, val label: String, val fresh: Int, val total: Int) {
    /** 有新的写 "名字 N", 没有新的只写名字 (同协议 feedHomeChipText)。 */
    val text: String get() = if (fresh > 0) "$label $fresh" else label
}

data class FeedHome(val since: Long, val total: Int, val fresh: Int, val interrupts: List<FeedItem>, val groups: List<FeedHomeGroup>, val aside: List<FeedItem>) {
    /** 这条算不算上次打开之后新到的 (同协议 feedHomeIsNew): 第一次打开不标。 */
    fun isNew(it: FeedItem): Boolean = feedHomeIsNew(since, it.ts)

    /** 概览 (同协议 feedHomeOverview): 要你处理, 每件事, 关系不大的; 平铺时 要你处理 + 其他。 */
    val overview: List<FeedHomeChip> get() {
        fun n(xs: List<FeedItem>) = xs.count { it.ts > since }
        val out = ArrayList<FeedHomeChip>()
        if (interrupts.isNotEmpty()) out += FeedHomeChip(FEED_CHIP_INTERRUPTS, FEED_INTERRUPT_TITLE, n(interrupts), interrupts.size)
        if (groups.isEmpty()) {
            if (out.isNotEmpty() && aside.isNotEmpty()) out += FeedHomeChip(FEED_CHIP_ASIDE, FEED_FLAT_REST, n(aside), aside.size)
            return out
        }
        groups.forEach { g -> out += FeedHomeChip(g.id, g.goal, g.fresh, g.items.size) }
        if (aside.isNotEmpty()) out += FeedHomeChip(FEED_CHIP_ASIDE, FEED_ASIDE_TITLE, n(aside), aside.size)
        return out
    }

    /** 顶上一行的前半 (同协议 feedHomeSince); 后面跟着概览时加冒号。 */
    fun sinceText(stamp: String): String {
        val colon = if (overview.any { it.fresh > 0 }) "：" else ""
        if (since <= 0) return "共 $total 条$colon"
        return if (fresh > 0) "上次打开 $stamp 之后新增 $fresh 条$colon" else "上次打开 $stamp 之后没有新的, 共 $total 条"
    }
}

private const val SEP = " · "
const val FEED_ASIDE_TITLE = "关系不大的"
const val FEED_ASIDE_PEEK = 3
const val FEED_GROUP_PEEK = 2
const val FEED_INTERRUPT_TITLE = "要你处理"
const val FEED_FLAT_REST = "其他"
const val FEED_CHIP_INTERRUPTS = "interrupts"
const val FEED_CHIP_ASIDE = "aside"
const val FEED_MOVED_TEXT = "已移到$FEED_ASIDE_TITLE"
const val FEED_NEW = "新"
fun feedAsideSub(n: Int): String = "可能相关或没挂上, $n 条"
fun feedGroupMore(n: Int): String = "还有 $n 条"
fun feedHomeIsNew(since: Long, ts: Long): Boolean = since > 0 && ts > since

// 判词语气的轻重, 同协议 TONE_RANK
private val TONE_RANK = mapOf("danger" to 5, "warning" to 4, "success" to 3, "primary" to 2, "default" to 1, "muted" to 0)
private fun rank(v: FeedVerdict): Int = TONE_RANK[v.tone ?: "default"] ?: 1

/** 父 Agent 的结论: batches 按新到旧, 同一件事取最先遇到的 (最新)。 */
fun feedHeadsOf(batches: List<List<Pair<String, String>>>): Map<String, String> {
    val out = LinkedHashMap<String, String>()
    for (hs in batches) for ((g, t) in hs) out.putIfAbsent(g, t)
    return out
}

/**
 * items 按新到旧 (信息流的顺序); 规则同协议 feedHome: 一条强关联都没有时 groups 为空, 界面退回平铺。
 * [moved] 是这次打开里刚标关联错了的: 进 aside, 原组按原位置留一格占位, 组里只剩占位时整组不画。
 */
fun feedHome(items: List<FeedItem>, since: Long, heads: Map<String, String> = emptyMap(), moved: (String) -> Boolean = { false }, relWrong: (String) -> Boolean = { false }): FeedHome {
    val interrupts = ArrayList<FeedItem>()
    val aside = ArrayList<FeedItem>()
    val by = LinkedHashMap<String, MutableList<FeedHomeSlot>>()
    for (it in items) {
        if (it.shape == FeedDeep.SHAPE_ALERT) { interrupts += it; continue }
        val rel = it.rel
        val strong = rel != null && rel.strong
        val wrong = relWrong(it.key)
        if (strong && (!wrong || moved(it.key))) by.getOrPut("${rel!!.kind}:${rel.goal}") { ArrayList() } += FeedHomeSlot(it, wrong)
        if (!strong || wrong) aside += it
    }
    val groups = by.mapNotNull { (id, slots) ->
        val list = slots.filter { !it.moved }.map { it.it }
        if (list.isEmpty()) return@mapNotNull null
        val rel = list.first().rel!!
        var latest = list.first()
        var verdict: FeedVerdict? = null
        for (it in list) {
            if (it.ts > latest.ts) latest = it
            it.verdict?.let { v -> if (verdict == null || rank(v) > rank(verdict!!)) verdict = v }
        }
        FeedHomeGroup(id, rel.goal, rel.kind, list, slots, list.count { it.ts > since }, verdict, latest.title, heads[rel.goal])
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
