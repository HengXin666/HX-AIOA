package com.hengxin.aioa.ui

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.NewMessagesChip
import com.hengxin.aioa.ui.chat.sendIn
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.TimeZone

// 会话消息列表 (从 ChatScreen.kt 抽出): 群聊与云 Agent 对话页共用, 行为一处维护。
// 倒序列表 (索引 0 是最新), 新消息进来不用滚动也自带动画; 停在底部自动跟上, 往上翻着看只计数显示 "新消息" 小条;
// 自己发消息回到底部; 接近最早一条预取上一页; 跳转定位并高亮; 按天分隔, 同一人连续发合并成一串
// 同一个人连续发且间隔不超过这个时间, 合并成一串, 只在第一条显示名字与头像
private const val RUN_GAP_MS = 3 * 60_000L
// 离最早一条还剩几项时开始翻上一页
private const val PREFETCH = 15
private const val HIGHLIGHT_MS = 1600L
// 离底部几行以内算 "在底部"
private const val BOTTOM_SLACK = 1
private const val PCT_SCALE = 100
private const val FOOTER_KEY = "footer"

// 列表项
private sealed interface ChatRow {
    val key: String

    data class Day(val ts: Long, val seq: Long) : ChatRow {
        override val key get() = "d$seq"
    }

    data class Bubble(val msg: ServerFrame.Msg, val head: Boolean) : ChatRow {
        // 自己发的按 cid 作键, 和发送中的那行同一个键, 回执到了原地替换, 不闪
        override val key get() = if (msg.mine && msg.cid != null) "c${msg.cid}" else "m${msg.seq}"
    }

    data class Local(val p: Pending) : ChatRow {
        override val key get() = "c${p.cid}"
    }
}

/** 列表要的数据与回调; 群聊由 ChatGroups 提供, 云 Agent 由适配层 (cloudagent/CaThread.kt) 提供。 */
internal class ThreadSource(
    val key: String,
    val messages: List<ServerFrame.Msg>,
    val pending: List<Pending>,
    val sendTick: Int,
    val isMine: (ServerFrame.Msg) -> Boolean,
    val showSender: Boolean,
    // 内容会原地变化 (逐字输出) 时传一个随内容变的值, 列表据此重排; 群聊不传, 照旧按条数与首尾 seq
    val version: Any? = null,
    val onLoadOlder: () -> Unit = {},
    val onRetry: (Pending) -> Unit = {},
    val jump: () -> Long? = { null },
    val onJumped: () -> Unit = {},
)

/** 每条气泡怎么画: 默认就是群聊气泡; 调用方可以换成自己的 (仍应调用 MessageBubble, 只换正文与状态)。 */
internal typealias BubbleSlot = @Composable (msg: ServerFrame.Msg, mine: Boolean, spot: BubbleSpot, modifier: Modifier) -> Unit

@Composable
internal fun ChatThread(
    src: ThreadSource,
    actions: BubbleActions?,
    picking: Picking,
    modifier: Modifier,
    bubble: BubbleSlot? = null,
    below: (@Composable (msg: ServerFrame.Msg, mine: Boolean) -> Unit)? = null,
    footer: (@Composable () -> Unit)? = null,
) {
    val messages = src.messages
    val rows = remember(messages.size, messages.firstOrNull()?.seq, messages.lastOrNull()?.seq, src.pending.toList(), src.version) {
        buildRows(messages.distinctBy { it.seq }, src.pending.toList())
    }
    val state = rememberLazyListState()
    val atBottom by remember { derivedStateOf { state.firstVisibleItemIndex <= BOTTOM_SLACK } }
    var unseen by remember(src.key) { mutableStateOf(0) }
    LaunchedEffect(rows.firstOrNull()?.key) {
        if (atBottom) state.animateScrollToItem(0) else if ((rows.firstOrNull() as? ChatRow.Bubble)?.msg?.mine == false) unseen++
    }
    LaunchedEffect(atBottom) { if (atBottom) unseen = 0 }
    // 自己发消息: 不管翻到哪都回到底部
    LaunchedEffect(src.sendTick) { if (src.sendTick > 0) state.animateScrollToItem(0) }
    val scope = rememberCoroutineScope()
    val nearTop by remember { derivedStateOf { (state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= state.layoutInfo.totalItemsCount - PREFETCH } }
    val loadOlder by rememberUpdatedState(src.onLoadOlder)
    LaunchedEffect(nearTop) { if (nearTop) loadOlder() }
    var highlight by remember { mutableStateOf<Long?>(null) }
    val latest by rememberUpdatedState(rows)
    val cur by rememberUpdatedState(src)
    LaunchedEffect(Unit) {
        snapshotFlow { cur.jump() }.collect { seq ->
            if (seq == null) return@collect
            val idx = latest.indexOfFirst { it is ChatRow.Bubble && it.msg.seq == seq }
            if (idx >= 0) state.animateScrollToItem(idx)
            highlight = seq
            cur.onJumped()
            delay(HIGHLIGHT_MS)
            highlight = null
        }
    }
    Box(modifier.fillMaxWidth()) {
        LazyColumn(Modifier.fillMaxSize(), state, reverseLayout = true, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)) {
            if (footer != null) item(key = FOOTER_KEY) { footer() }
            items(rows.size, key = { rows[it].key }, contentType = { rows[it]::class.hashCode() }) { i ->
                val mod = Modifier.animateItem()
                when (val row = rows[i]) {
                    is ChatRow.Day -> DayChip(row.ts, mod)
                    is ChatRow.Bubble -> Column(mod) {
                        val mine = src.isMine(row.msg)
                        val spot = BubbleSpot(row.head, src.showSender, highlight == row.msg.seq, picking.on, picking.seqs?.contains(row.msg.seq) == true)
                        if (bubble != null) bubble(row.msg, mine, spot, Modifier) else MessageBubble(row.msg, mine, spot, actions, Modifier)
                        below?.invoke(row.msg, mine)
                    }
                    is ChatRow.Local -> {
                        val p = row.p
                        MessageBubble(
                            ServerFrame.Msg(-1, p.ts, Me.label, p.text, p.cid, src.key, p.reply, mine = true, mentions = p.mentions),
                            true,
                            BubbleSpot(head = true, showSender = false, highlight = false),
                            null,
                            mod.sendIn(),
                            status = when {
                                p.progress != null -> "上传中 ${(p.progress * PCT_SCALE).toInt()}%"
                                p.failed -> (p.error?.let { "$it, " } ?: "发送失败, ") + "点击重发"
                                else -> "发送中"
                            },
                            onStatus = if (p.failed) ({ src.onRetry(p) }) else null,
                        )
                    }
                }
            }
        }
        if (unseen > 0 && !atBottom) {
            NewMessagesChip(unseen, Modifier.align(Alignment.BottomEnd).padding(12.dp)) {
                unseen = 0
                scope.launch { state.animateScrollToItem(0) }
            }
        }
    }
}

private fun dayOf(ts: Long): Long = (ts + TimeZone.getDefault().getOffset(ts)) / DateUtils.DAY_IN_MILLIS

private fun sameDay(a: Long, b: Long): Boolean = dayOf(a) == dayOf(b)

// 由旧到新扫一遍, 再整体倒过来交给倒序列表; 本地待发的排在最新
private fun buildRows(messages: List<ServerFrame.Msg>, pending: List<Pending>): List<ChatRow> {
    val rows = ArrayList<ChatRow>(messages.size + pending.size + 8)
    for (i in messages.indices) {
        val m = messages[i]
        val prev = messages.getOrNull(i - 1)
        val newDay = prev == null || !sameDay(prev.ts, m.ts)
        if (newDay) rows.add(ChatRow.Day(m.ts, m.seq))
        val head = newDay || prev!!.src != m.src || m.ts - prev.ts > RUN_GAP_MS
        rows.add(ChatRow.Bubble(m, head))
    }
    // 回执和本地那行同时存在的一瞬间只留回执, 免得键重复
    val sent = messages.mapNotNullTo(HashSet()) { it.cid }
    pending.forEach { if (it.cid !in sent) rows.add(ChatRow.Local(it)) }
    rows.reverse()
    return rows
}
