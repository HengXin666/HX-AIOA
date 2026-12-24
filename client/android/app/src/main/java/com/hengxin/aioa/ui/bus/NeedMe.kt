package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.produceState
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.kit.FeedItem
import com.hengxin.aioa.link.NavCodec
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.proto.Lane
import com.hengxin.aioa.proto.OverviewItem
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.proto.laneOf
import com.hengxin.aioa.proto.toMsg
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.ago
import com.hengxin.aioa.ui.chat.plainPreview
import com.hengxin.aioa.ui.toFeed
import kotlinx.coroutines.delay

// 稍后到期要重新出现: 每分钟看一次就够
private const val SNOOZE_TICK_MS = 60_000L

/**
 * 需要我的一件, 即铃铛协作道 (#270): 等待回答的任务, 成员发的 `need_me` 且没处理的事件, @我 且未读的会话。推送源的事件走数据道 (BellData.kt)。
 * 来源报错, Agent 掉线, 白名单, 新版本不在这里, 进 "系统" 会话。
 */
sealed interface Need {
    val id: String
    val icon: String
    val title: String
    val meta: String
    /** 所在会话; 不在会话里的 Agent 任务为 null (铃铛归私聊, 不进折叠条, 见 ownsActivity / inFold)。 */
    val channel: String?

    data class Task(val task: TaskSnapshot, override val channel: String? = null) : Need {
        override val id get() = "t:${task.id}"
        override val icon get() = "list-checks"
        override val title get() = task.prompt?.question?.takeIf { it.isNotBlank() } ?: task.title
        override val meta get() = task.agent + if (task.prompt?.danger == true) " · 高风险" else ""
    }

    data class Event(val item: OverviewItem, val feed: FeedItem) : Need {
        override val id get() = "e:${item.ev.id}"
        override val icon get() = feed.icon
        override val title get() = feed.title
        override val meta get() = listOfNotNull(feed.source, feed.time).joinToString(" · ")
        override val channel: String get() = item.ev.toMsg().groupKey()
    }

    data class AtMe(val row: GroupRowData, val name: String) : Need {
        override val id get() = "m:${row.key}"
        override val icon get() = "at-sign"
        override val title get() = "$name 里有人 @我"
        override val meta get() = row.last?.let { plainPreview(it.text) }.orEmpty()
        override val channel: String get() = row.key
    }
}

/** 稍后: 只在本机记 (G5 之前没有跨设备一致), 进程结束就忘。 */
object TraySnooze {
    private val until = mutableStateMapOf<String, Long>()

    fun snooze(id: String, ms: Long) { until[id] = System.currentTimeMillis() + ms }

    fun hidden(id: String, now: Long): Boolean = (until[id] ?: 0L) > now

    val count: Int get() = until.size
}

/** 当前需要我的全部, 按 任务 (要拍板) → 事件 → @我 排; 稍后的先藏起来。 */
@Composable
fun rememberNeeds(chat: ChatModel): List<Need> {
    val now by produceState(System.currentTimeMillis()) { while (true) { delay(SNOOZE_TICK_MS); value = System.currentTimeMillis() } }
    val feed = chat.feed
    val tasks = feed.tasks.values.filter { it.state == Constants.TASK_WAITING }.sortedByDescending { it.updated }.map { Need.Task(it, feed.taskChannel[it.id]) }
    val events = feed.layers[Constants.PRIORITY_NEED_ME].orEmpty()
        .filter { it.ev.kind != Constants.KIND_TASK && laneOf(it.ev.kind, it.ev.by) == Lane.Collab && !chat.seen.has(it.ev.id) }
        .map { Need.Event(it, it.toFeed(now)) }
    val g = chat.groups
    val mentions = g.rows().filter { it.atMe && it.alerts > 0 }.sortedByDescending { it.order }
        .map { Need.AtMe(it, g.directory.title(it.key)) }
    return (tasks + events + mentions).filter { !TraySnooze.hidden(it.id, now) }
}

/** 处理掉一件 (忽略 / 看过): 事件记已看并让群里也算已读; 任务与 @我 由各自的动作消掉。 */
fun dismissNeed(chat: ChatModel, need: Need) {
    if (need is Need.Event) {
        chat.seen.mark(need.item.ids.ifEmpty { listOf(need.item.ev.id) } + need.item.ev.id)
        if (need.item.ev.seq > 0) chat.groups.markSeen(listOf(need.item.ev.seq))
    }
}

/** 去看这件: 事件有跳转目标先去目标, 否则去会话; 没有地方可去返回 false。 */
fun openNeed(chat: ChatModel, need: Need): Boolean = when (need) {
    is Need.Event -> {
        dismissNeed(chat, need)
        // 事件自带跳转目标 (data.open) 时点开要去它说的那页, 与系统通知一致
        NavCodec.parse(need.item.ev.open)?.let(NavRouter::open) ?: chat.groups.openAt(need.channel, need.item.ev.seq)
        true
    }
    is Need.AtMe -> { chat.groups.openGroup(need.row.key); true }
    is Need.Task -> false
}

/** 托盘行的时间: 任务按更新时间。 */
fun needTime(need: Need): String = if (need is Need.Task) ago(need.task.updated) else ""
