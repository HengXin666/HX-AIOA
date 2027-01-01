package com.hengxin.aioa.ui.chat

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.RailWorkers
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.V1Decode
import com.hengxin.aioa.proto.toMsg
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

// 议题 (#833) 的取数与页面状态: 接口 docs/api/topics.md (人用, 路径带群); 界面在 TopicPages.kt, 画法在 pages 的 TopicViews.kt
private const val CHATS = ApiPaths.PATH_CHATS
private const val TOPICS = "topics"
private const val THREADS = "threads"
private const val ESCALATE = "escalate"
private const val GET = "GET"
private const val POST = "POST"
private const val PATCH = "PATCH"
private const val PREFS = "topics"
private const val FAILED = "读取失败"

/** 选择态 (开成议题 / 拉出议题): anchor 是起点 seq; withDraft 为真时 (开成议题) 发送时把输入框里 @ 那句发进议题。 */
data class TopicPick(val group: String, val anchor: Long, val withDraft: Boolean)

class TopicState(private val context: Context) {
    /** 正在看的议题 (群, 议题 id); 换群后不再算数。 */
    var open by mutableStateOf<Pair<String, Long>?>(null)
        private set
    /** 打开议题后要定位的消息 seq (#2126, 切点 ui.chat.message.reveal), 议题内页定位后置空。 */
    var focus by mutableStateOf<Long?>(null)
    /** 点引用定位时原消息的 id (#2143), 换了新 seq 时靠它找 */
    var focusId: String? = null
    /** 每个群展开了哪些议题卡下的收进消息。 */
    val unfolded = mutableStateMapOf<String, Set<Long>>()
    /** 每个群的议题 (all=1 全量, 由 topic.list.order 排好), 列表页与群流的 "议题 N" 共用。 */
    val lists = mutableStateMapOf<String, List<Topic>>()
    /** 每个群没挂议题的派活 (未归类视图, 切点 topic.unsorted.list 服务端列好), 议题列表页底下一组。 */
    val unsorted = mutableStateMapOf<String, List<TopicUnsorted>>()
    var pick by mutableStateOf<TopicPick?>(null)

    fun openIn(group: String): Long? = open?.takeIf { it.first == group }?.second
    fun show(group: String, id: Long) { open = group to id }
    fun close() { open = null }
    fun unfoldedIn(group: String): Set<Long> = unfolded[group].orEmpty()
    fun toggleFold(group: String, id: Long) { unfolded[group] = unfoldedIn(group).let { if (id in it) it - id else it + id } }
    fun openCount(group: String): Int = lists[group].orEmpty().count { it.open }

    /** 开成议题开关: 每个人在每个群记住上次的选择, 默认关 (主人 2026-12-20)。 */
    private val switches = mutableStateMapOf<String, Boolean>()
    fun switchOn(group: String): Boolean = switches[group] ?: prefs().getBoolean(switchKey(group), false)
    fun setSwitch(group: String, on: Boolean) { switches[group] = on; prefs().edit().putBoolean(switchKey(group), on).apply() }

    /** 群流里收到新版议题卡时顺手更新列表, 计数跟着变。 */
    fun upsert(t: Topic) {
        lists[t.room]?.let { l -> if (t !in l) lists[t.room] = Topics.order(l.filter { it.id != t.id } + t) }
        onTopic?.invoke(t)
    }

    /** 议题卡新版的旁听者 (正文里 议题#号 的胶囊跟着换状态, #1782)。 */
    var onTopic: ((Topic) -> Unit)? = null

    suspend fun load(group: String): Result<List<Topic>> = call(GET, group, listOf(TOPICS), query = mapOf("all" to "1")) { Topics.list(it).first to Topics.unsorted(it) }
        .onSuccess { (l, u) -> lists[group] = l; unsorted[group] = u }
        .map { it.first }

    suspend fun create(group: String, body: JSONObject): Result<Topic> = call(POST, group, listOf(TOPICS), body) { o -> Topics.parse(o.optJSONObject("topic")) ?: error(FAILED) }
        .onSuccess(::upsertOrAdd)

    /** 议题与议题里 before 之前最近的消息 (按 seq 升序)。 */
    suspend fun page(group: String, id: Long, before: Long? = null, limit: Int? = null): Result<Pair<Topic, List<ServerFrame.Msg>>> =
        call(GET, group, listOf(TOPICS, id.toString()), query = before?.let { mapOf("before" to it.toString()) }.orEmpty() + limit?.let { mapOf("limit" to it.toString()) }.orEmpty()) { o ->
            val t = Topics.parse(o.optJSONObject("topic")) ?: error(FAILED)
            val a = o.optJSONArray("messages")
            t to (0 until (a?.length() ?: 0)).mapNotNull { i -> a?.optJSONObject(i)?.let { runCatching { V1Decode.envelope(it).toMsg() }.getOrNull() } }.sortedBy { it.seq }
        }

    suspend fun patch(group: String, id: Long, body: JSONObject): Result<Topic> = call(PATCH, group, listOf(TOPICS, id.toString()), body) { saved(it) }.onSuccess(::upsertOrAdd)

    suspend fun close(group: String, id: Long, conclusion: String): Result<Topic> =
        call(POST, group, listOf(TOPICS, id.toString(), "close"), JSONObject().put("conclusion", conclusion.trim())) { saved(it) }.onSuccess(::upsertOrAdd)

    suspend fun edits(group: String, id: Long): Result<List<TopicEdit>> = call(GET, group, listOf(TOPICS, id.toString(), "edits")) { Topics.edits(it) }

    /** 协作分段 (#2425): 议题下的线程与升级账本; 一条线程的类型化时间线。 */
    suspend fun threads(group: String, id: Long): Result<TopicThreadList> = call(GET, group, listOf(TOPICS, id.toString(), THREADS)) { TopicThreads.list(it) }
    suspend fun thread(group: String, tid: String): Result<List<ThreadEntryRow>> = call(GET, group, listOf(THREADS, tid)) { TopicThreads.entries(it) }
    /** 升级给我 (#2567): 把线程升级给自己。 */
    suspend fun escalate(group: String, tid: String): Result<Unit> = call(POST, group, listOf(THREADS, tid, ESCALATE), JSONObject()) { }

    suspend fun revert(group: String, id: Long, edit: Long): Result<Topic> =
        call(POST, group, listOf(TOPICS, id.toString(), "edits", edit.toString(), "revert")) { saved(it) }.onSuccess(::upsertOrAdd)

    /** 默认起点与勾选 (服务端切点 topic.anchor.collect): 引用了哪条从哪条起。 */
    suspend fun anchor(group: String, quote: Long? = null): Result<TopicAnchor> =
        call(GET, null, listOf(group, "topic-anchor"), query = quote?.let { mapOf("quote" to it.toString()) }.orEmpty()) { Topics.anchor(it) }

    /** 放进议题…: 把一条群消息加进议题卡的引用, 原消息留在群流。 */
    suspend fun addRef(group: String, t: Topic, seq: Long): Result<Topic> =
        patch(group, t.id, JSONObject().put("refs", org.json.JSONArray((t.card.refs + seq).distinct().sorted())))

    private fun saved(o: JSONObject): Topic = Topics.parse(o.optJSONObject("topic")) ?: error(FAILED)

    private fun upsertOrAdd(t: Topic) { lists[t.room] = Topics.order(lists[t.room].orEmpty().filter { it.id != t.id } + t) }

    // group 为空时 segs 已含群 (topic-anchor 不在 topics 下面)
    private suspend fun <T> call(method: String, group: String?, segs: List<String>, body: JSONObject? = null, query: Map<String, String> = emptyMap(), read: (JSONObject) -> T): Result<T> =
        withContext(Dispatchers.IO) {
            val r = Api.call(context, method, listOf(CHATS) + listOfNotNull(group) + segs, body, query)
            val b = r.body
            if (b == null) Result.failure(IllegalStateException(r.error ?: FAILED)) else runCatching { read(b) }
        }

    /** 议题列表里 "N 个在干活" 展开了哪些议题 (切点 ui.chat.topic.rail, 同 Web 记在本机): 每个人在每个群记住, 默认收起 (RailWorkers.OPEN)。 */
    private val rails = mutableStateMapOf<String, Set<Long>>()
    fun railOpen(group: String, id: Long): Boolean = (id in railSet(group)) != RailWorkers.OPEN
    fun toggleRail(group: String, id: Long) {
        val s = railSet(group).let { if (id in it) it - id else it + id }
        rails[group] = s
        prefs().edit().putStringSet(railKey(group), s.mapTo(HashSet()) { it.toString() }).apply()
    }
    private fun railSet(group: String): Set<Long> = rails[group] ?: prefs().getStringSet(railKey(group), null).orEmpty().mapNotNullTo(HashSet()) { it.toLongOrNull() }

    private fun prefs() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun railKey(group: String) = "rail:${Me.uid.orEmpty()}:$group"
    private fun switchKey(group: String) = "switch:${Me.uid.orEmpty()}:$group"
}
