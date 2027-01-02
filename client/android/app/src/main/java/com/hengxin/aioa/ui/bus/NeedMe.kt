package com.hengxin.aioa.ui.bus

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.ui.rememberTicking
import androidx.compose.runtime.mutableStateMapOf
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.NEED_ME_KIND_EVENT
import com.hengxin.aioa.proto.NEED_ME_KIND_TASK
import com.hengxin.aioa.proto.NeedMeItem
import com.hengxin.aioa.proto.NeedMeList
import com.hengxin.aioa.proto.NeedMeView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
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

// 稍后到期要重新出现: 每分钟看一次就够
private const val SNOOZE_TICK_MS = 60_000L
// 比 SeenStore 写分诊晚一点再重拉, 处理掉一条后服务端已记上 (同 Web core/need-me.ts)
private const val NEED_ME_SETTLE_MS = 1_200L
private const val NEED_ME_GET = "GET"

/**
 * 需要我的一件 (#270, #2502): 服务端 GET /need-me 定哪几件 (等待回答的任务, 成员发的 `need_me` 且没处理的事件), 本机按已读补 @我 且未读的会话。推送源的事件走数据道 (BellData.kt)。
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

    /** 服务端列了, 本机快照还没到的一件 (含议题关卡, 本地 Agent 要人): 只画标题, 点开去它的群, 关卡进议题 (NeedMeView.remote)。 */
    data class Remote(val item: NeedMeItem) : Need {
        val view get() = NeedMeView.remote(item)
        override val id get() = item.id
        override val icon get() = if (item.kind == NEED_ME_KIND_TASK || view.topic != null) "list-checks" else "bell"
        override val title get() = view.title
        override val meta get() = ""
        override val channel: String? get() = item.channel
    }
}

/** 服务端那份 "需要我" (#2502): 两端读同一份, 红点同源; 本机看到输入变了 (签名) 才防抖重拉, 不轮询。 */
object NeedMeRemote {
    var items by mutableStateOf<List<NeedMeItem>?>(null)
        private set
    private var sig: String? = null

    suspend fun sync(context: Context, next: String) {
        if (next == sig) return
        sig = next
        try {
            delay(if (items == null) 0L else NEED_ME_SETTLE_MS)
            val r = withContext(Dispatchers.IO) { Api.call(context, NEED_ME_GET, listOf(ApiPaths.PATH_NEED_ME)) }
            // 老服务端 404 或断网: 留着上一份, 一份都没有就回落本机算的
            NeedMeList.parse(r.body)?.let { items = it }
        } catch (e: CancellationException) {
            if (sig == next) sig = null
            throw e
        }
    }
}

/** 稍后: 只在本机记 (G5 之前没有跨设备一致), 进程结束就忘。 */
object TraySnooze {
    private val until = mutableStateMapOf<String, Long>()

    fun snooze(id: String, ms: Long) { until[id] = System.currentTimeMillis() + ms }

    fun hidden(id: String, now: Long): Boolean = (until[id] ?: 0L) > now

    val count: Int get() = until.size
}

/** 当前需要我的全部: 哪几件与顺序取服务端 (关卡 → 任务 → 事件), 行用本机快照画, @我 补在最后; 没拉到服务端那份时按本机算; 稍后的先藏起来。 */
@Composable
fun rememberNeeds(chat: ChatModel): List<Need> {
    val now by rememberTicking(SNOOZE_TICK_MS) { System.currentTimeMillis() }
    val feed = chat.feed
    val layer = feed.layers[Constants.PRIORITY_NEED_ME].orEmpty()
    val tasks = feed.tasks.values.filter { it.state == Constants.TASK_WAITING }.sortedByDescending { it.updated }.map { Need.Task(it, feed.taskChannel[it.id]) }
    val events = layer
        .filter { it.ev.kind != Constants.KIND_TASK && laneOf(it.ev.kind, it.ev.by) == Lane.Collab && !chat.seen.has(it.ev.id) }
        .map { Need.Event(it, it.toFeed(now)) }
    val g = chat.groups
    val mentions = g.rows().filter { it.atMe && it.alerts > 0 }.sortedByDescending { it.order }
        .map { Need.AtMe(it, g.directory.title(it.key)) }
    val context = LocalContext.current
    // 本地 Agent 要人 (在线状态里回合 blocked) 也并进签名, 角标立即刷新 (同 Web needMeSig)
    val blocked = chat.groups.presence.blocked().map { "b$it" }
    val sig = (tasks.map { "${it.id}@${it.task.updated}" } + layer.map { "e${it.ev.id}@${it.ev.ts}" } + events.map { it.id } + blocked).sorted().joinToString("|")
    LaunchedEffect(sig) { NeedMeRemote.sync(context, sig) }
    val server = NeedMeRemote.items
    val all = if (server == null) tasks + events + mentions else {
        val local = (tasks + events + mentions).associateBy { it.id }
        val shown = server.filter { !(it.kind == NEED_ME_KIND_EVENT && chat.seen.has(it.raw)) }
        shown.map { local[it.id] ?: Need.Remote(it) } + mentions.filter { m -> server.none { it.id == m.id } }
    }
    return all.filter { !TraySnooze.hidden(it.id, now) }
}

/** 处理掉一件 (忽略 / 看过): 事件记已看并让群里也算已读; 任务与 @我 由各自的动作消掉。 */
fun dismissNeed(chat: ChatModel, need: Need) {
    if (need is Need.Event) {
        chat.seen.mark(need.item.ids.ifEmpty { listOf(need.item.ev.id) } + need.item.ev.id)
        if (need.item.ev.seq > 0) chat.groups.markSeen(listOf(need.item.ev.seq))
    }
    if (need is Need.Remote && need.item.kind == NEED_ME_KIND_EVENT) chat.seen.mark(listOf(need.item.raw))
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
    is Need.Remote -> {
        dismissNeed(chat, need)
        val topic = need.view.topic
        need.channel?.let { ch ->
            // 关卡: 打开群再弹出那个议题 (同正文 议题#号 胶囊)
            if (topic == null) chat.groups.openGroup(ch)
            else {
                chat.groups.openAt(ch, 0)
                chat.groups.topics.show(ch, topic)
            }
            true
        } ?: false
    }
    is Need.Task -> false
}

/** 托盘行的时间: 任务按更新时间。 */
fun needTime(need: Need): String = if (need is Need.Task) ago(need.task.updated) else ""
