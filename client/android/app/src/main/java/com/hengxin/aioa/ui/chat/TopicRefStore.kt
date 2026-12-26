package com.hengxin.aioa.ui.chat

import android.content.Context
import androidx.compose.runtime.mutableStateMapOf
import com.hengxin.aioa.kit.TopicRefInfo
import com.hengxin.aioa.kit.TopicRefSource
import com.hengxin.aioa.kit.TopicRefStatus
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// 消息正文里 议题#号 的胶囊数据 (#1782, 同 Web core/topic-refs.ts): 本地已有的议题列表直接用; 没有的号画出来时攒一批查一次 (GET topic-refs) 并记住,
// 查不到 (不存在或看不到的群) 记成没有, 原样文字; 状态随群流里的议题卡变 (TopicState.upsert), 不轮询
private const val BATCH_MS = 40L
private const val IDS_Q = "ids"
private const val GET = "GET"

class TopicRefStore(
    private val context: Context,
    private val scope: CoroutineScope,
    private val topics: TopicState,
    private val openTopic: (room: String, id: Long) -> Unit,
    // 群名 (长按卡里写所在群) 与按号取一次议题 (长按卡里点了才取), App 侧给
    private val roomName: (room: String) -> String? = { null },
    private val loadTopic: suspend (room: String, id: Long) -> Unit = { _, _ -> },
) : TopicRefSource {
    // 值为 null: 查过, 不存在或看不到
    private val known = mutableStateMapOf<Long, TopicRefInfo?>()
    private val queued = LinkedHashSet<Long>()
    private var batch: Job? = null

    // 群流里收到新版议题卡时跟着换标题与状态
    init { topics.onTopic = ::update }

    private fun local(id: Long): TopicRefInfo? = topics.lists.values.firstNotNullOfOrNull { l -> l.firstOrNull { it.id == id } }?.let(::infoOf)

    override fun info(id: Long): TopicRefInfo? = local(id) ?: known[id]

    override fun want(id: Long) {
        if (local(id) != null || known.containsKey(id) || !queued.add(id)) return
        if (batch?.isActive == true) return
        batch = scope.launch {
            while (queued.isNotEmpty()) {
                delay(BATCH_MS)
                val ids = queued.toList().also { queued.clear() }
                val got = withContext(Dispatchers.IO) { Api.call(context, GET, listOf(ApiPaths.PATH_TOPIC_REFS), query = mapOf(IDS_Q to ids.joinToString(","))) }.body ?: continue
                val a = got.optJSONArray("refs")
                val found = (0 until (a?.length() ?: 0)).mapNotNull { i -> a?.optJSONObject(i) }.associate { o ->
                    o.optLong("id") to TopicRefInfo(o.optLong("id"), o.optString("room"), o.optString("title"), statusOf(TopicStatus.of(o.optString("status"))), tag = o.optString("tag").ifEmpty { null }, roomName = roomName(o.optString("room")))
                }
                ids.forEach { known[it] = found[it] }
            }
        }
    }

    override fun open(info: TopicRefInfo) = openTopic(info.room, info.id)

    // 长按卡 "点一下加载" (#1838): 只在用户点了才取一次议题, 取到的进 TopicState, info 随之带上目标与现在
    override fun load(info: TopicRefInfo) {
        scope.launch { loadTopic(info.room, info.id) }
    }

    /** 群流里收到新版议题卡: 查过的号跟着换标题与状态。 */
    fun update(t: Topic) { if (known.containsKey(t.id)) known[t.id] = infoOf(t) }

    private fun infoOf(t: Topic) = TopicRefInfo(t.id, t.room, t.title, statusOf(t.status), tag = t.tag, goal = t.card.goal, now = if (t.open) t.card.now else t.card.conclusion, roomName = roomName(t.room))

    private fun statusOf(s: TopicStatus) = when (s) {
        TopicStatus.Open -> TopicRefStatus.Open
        TopicStatus.Done -> TopicRefStatus.Done
        TopicStatus.Dropped -> TopicRefStatus.Dropped
    }
}
