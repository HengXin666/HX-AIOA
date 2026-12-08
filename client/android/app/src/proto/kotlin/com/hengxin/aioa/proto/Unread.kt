package com.hengxin.aioa.proto

// 会话内未读的纯逻辑 (#399, 同 Web core/unread.ts 与 ui/chat-view/unread.ts aboveLabel): 打开时停在第一条未读, 右上 "n 条未读"; 分隔线与右下浮条的字在组件库 ChatThread.kt

/** 一条消息在这里只看三样; gone 是撤回或删除的墓碑。 */
data class SeenItem(val seq: Long, val mine: Boolean, val gone: Boolean = false)

/** 已读位置 after 之后, 本地最早一条之前还有 n 条未读。 */
data class UnreadGap(val after: Long, val n: Int)

/** first: 第一条未读的 seq, 只在它已在本地时有; loaded: 本地有已读位置那条或更早的, 或没有更早的了; exact: count 是准数, 否则只是下限。 */
data class UnreadState(val count: Int, val first: Long?, val loaded: Boolean, val exact: Boolean)

object Unread {
    // 同协议 UNREAD_COUNT_MAX: 页前未读最多数到这么多
    const val COUNT_MAX = 1000
    // 点 "n 条未读" 时最多往前取几页
    const val REACH_PAGES = 10

    fun isUnread(m: SeenItem, after: Long): Boolean = m.seq > after && !m.mine && !m.gone

    /** read: 打开前的已读 seq; more: 还有更早的页; gap: 页前未读, 只认按同一个已读位置数的。 */
    fun state(items: List<SeenItem>, read: Long, more: Boolean, gap: UnreadGap? = null): UnreadState {
        val fresh = items.filter { isUnread(it, read) }
        val loaded = !more || (items.firstOrNull()?.seq ?: Long.MAX_VALUE) <= read
        if (loaded) return UnreadState(fresh.size, fresh.firstOrNull()?.seq, loaded = true, exact = true)
        val known = gap?.takeIf { it.after == read }?.n
        return UnreadState(fresh.size + (known ?: 0), null, loaded = false, exact = known != null && known < COUNT_MAX)
    }

    /** 本地库数出的 read 之后的未读总数 total 换成页前未读: 减去已在本页的。 */
    fun gapOf(items: List<SeenItem>, read: Long, total: Int): UnreadGap =
        UnreadGap(read, (total - items.count { isUnread(it, read) }).coerceAtLeast(0))

    /** 右上浮条: 数不出准数时条数只是下限。 */
    fun aboveLabel(s: UnreadState): String = "${s.count}${if (s.exact) "" else "+"} 条未读"
}
