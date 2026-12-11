package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import com.hengxin.aioa.proto.SeenItem
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.Unread
import com.hengxin.aioa.ui.ChatGroups
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

// 打开群停在第一条未读 (#399, 同 Web chat-view/useUnreadJump.ts): 分隔线 "以下为新消息", 未读开头不在本地时右上 "n 条未读"
private const val SYNC_WAIT_MS = 2_000L

/** 打开前的已读 seq, 本地库数出的它之后的未读条数, 打开时要定位到别的消息 (深链接优先)。 */
data class OpenRead(val read: Long, val total: Int, val deep: Boolean)

private fun seen(gr: GroupRoom): List<SeenItem> = gr.source.values.sortedBy { it.seq }.map { SeenItem(it.seq, it.mine, it.deleted != null) }

private fun lineId(gr: GroupRoom, read: Long): String? = seen(gr).firstOrNull { Unread.isUnread(it, read) }?.let { gr.idOfSeq(it.seq) }

/** 已读 read 之后的未读总数: 页前由服务端数, 本页 page 本地数; 只能在后台线程调用, 失败时 null。 */
internal fun pageUnread(history: ChatHistory, key: String, page: List<ServerFrame.Msg>, read: Long): Int? {
    val before = history.unreadBefore(key, page.first().seq, read) ?: return null
    return before + page.count { Unread.isUnread(SeenItem(it.seq, it.mine, it.deleted != null), read) }
}

/** 每次打开只定位一次; 分隔线按打开时的已读位置固定, 这次打开内不随已读上报移动。 */
@Composable
internal fun UnreadLanding(g: ChatGroups, gr: GroupRoom) {
    val at = g.opened ?: return
    val room = gr.room
    val items = seen(gr)
    val st = Unread.state(items, at.read, g.hasMore, Unread.gapOf(items, at.read, at.total))
    val line = st.first?.takeIf { st.count > 0 }?.let(gr::idOfSeq)
    var landed by remember(at.read, at.deep) { mutableStateOf(false) }
    SideEffect { room.unreadLine = line }
    // 服务端的页前条数晚到: 只改还挂着的右上条
    LaunchedEffect(at.total) { if (landed && line == null && room.unreadAbove != null) room.unreadAbove = Unread.aboveLabel(st) }
    LaunchedEffect(at.read, at.deep, items.isNotEmpty()) {
        if (landed || items.isEmpty()) return@LaunchedEffect
        landed = true
        when {
            at.deep || st.count == 0 -> Unit
            line != null -> room.land(line)
            else -> room.unreadAbove = Unread.aboveLabel(st)
        }
    }
}

/** 点右上 "n 条未读": 往前取页 (最多 REACH_PAGES 页) 直到未读开头在本地, 等它进了会话再跳到分隔线。 */
internal fun reachUnread(scope: CoroutineScope, g: ChatGroups, gr: GroupRoom) {
    val at = g.opened ?: return
    scope.launch {
        g.reach(at.read, Unread.REACH_PAGES)
        withTimeoutOrNull(SYNC_WAIT_MS) { snapshotFlow { lineId(gr, at.read) }.filterNotNull().first() }?.let(gr.room::land)
    }
}
