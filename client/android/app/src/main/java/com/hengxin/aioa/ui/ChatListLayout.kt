package com.hengxin.aioa.ui

/** 消息列表 v2 的一项: 会话, 置顶折叠条。 */
sealed interface ListEntry {
    val key: String

    data class Conv(val row: GroupRowData, val pinned: Boolean) : ListEntry {
        override val key get() = "g:${row.key}"
    }

    data class Fold(val hidden: Int, val open: Boolean) : ListEntry {
        override val key get() = "fold"
    }
}

/** 算不算 "有未读": 免打扰的群不算 (#139: 筛选与计数同一个口径)。 */
fun countsUnread(r: GroupRowData): Boolean = r.unread > 0 && !r.muted

/** "未读" 筛选旁的数字。 */
fun unreadCount(rows: List<GroupRowData>): Int = rows.sumOf { if (countsUnread(it)) it.unread else 0 }

/** 列表里的筛选: 标签 (只留这些 channel) 或只看未读; 都为空时是 "全部"。 */
data class ListFilter(val channels: Set<String>? = null, val unread: Boolean = false) {
    val active get() = channels != null || unread

    fun keep(r: GroupRowData): Boolean = (channels == null || r.key in channels) && (!unread || countsUnread(r))
}

const val PINS_SHOWN = 3

/** 排列: 置顶在上 (超过 3 个折叠), 其余按最近时间; 有筛选时命中的会话直接列出。域只在进入项目后的首页里 (#309)。 */
fun layoutList(rows: List<GroupRowData>, filter: ListFilter, pinsOpen: Boolean): List<ListEntry> {
    val byOrder = compareByDescending<GroupRowData> { it.order }
    if (filter.active) {
        val hit = rows.filter(filter::keep)
        return hit.filter { it.pinned }.sortedWith(byOrder).map { ListEntry.Conv(it, true) } +
            hit.filter { !it.pinned }.sortedWith(byOrder).map { ListEntry.Conv(it, false) }
    }
    val out = ArrayList<ListEntry>()
    val pinned = rows.filter { it.pinned }.sortedWith(byOrder)
    val shown = if (pinsOpen || pinned.size <= PINS_SHOWN) pinned else pinned.take(PINS_SHOWN)
    shown.forEach { out += ListEntry.Conv(it, true) }
    if (pinned.size > PINS_SHOWN) out += ListEntry.Fold(pinned.size - PINS_SHOWN, pinsOpen)
    out += rows.filter { !it.pinned }.sortedWith(byOrder).map { ListEntry.Conv(it, false) }
    return out
}
