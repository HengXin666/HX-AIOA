package com.hengxin.aioa.ui.feed

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.hxui.kitToast
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.ApiReply
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.proto.FeedStream
import com.hengxin.aioa.proto.ServerFrame
import org.json.JSONObject

// FeedItem, 状态常量与 FeedMarkStore 在 pages 的 FeedFace.kt (截图测试也编它)

private fun JSONObject.s(k: String) = optString(k).trim().ifEmpty { null }

/** 解析一条消息的 data.feed; 没有 feed 的旧格式消息交给 legacyItems 拆条, 让信息流里样式也统一。 */
fun feedOf(m: ServerFrame.Msg, tags: List<FeedTag> = DEFAULT_TAGS): List<FeedItem> {
    val raw = m.feed?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return legacyItems(m, tags)
    val source = raw.s("source") ?: m.src
    val arr = raw.optJSONArray("items") ?: return emptyList()
    return (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let { feedItemOf(it, source, m.ts, m.seq) } }
}

/**
 * 群里所有条目, 新的在前 (#853): 版本更新 (短讯) 与指令更新 (系统通知, #18843) 不进流; 同 key 或同标题只留最新一次; 同 key 历次推送的走势按时刻并成一条长走势。
 */
fun feedItems(messages: List<ServerFrame.Msg>, tags: List<FeedTag> = DEFAULT_TAGS): List<FeedItem> {
    val all = messages.filterNot { FeedStream.isNotice(it.sid) }.sortedByDescending { it.seq }.flatMap { feedOf(it, tags) }.filterNot { !it.isArticle && FeedStream.isRelease(it.title) }
    val history = all.groupBy { it.key }
    val keys = HashSet<String>()
    val titles = HashSet<String>()
    return all.filter { keys.add(it.key) && titles.add(FeedStream.titleKey(it.title).ifEmpty { it.key }) }.map { e ->
        val past = history[e.key].orEmpty().mapNotNull { h -> h.series }
        // 并完还不够点数 (#1151) 就当没有走势: 墙上不画走势条, 阅读页不出图, 不画两三个点连成的假图
        val series = if (past.size > 1) FeedStream.merge(past) else e.series
        if (series === e.series && FeedDeep.drawable(series)) e else e.copy(series = series?.takeIf(FeedDeep::drawable))
    }
}

/**
 * 群里聊每篇的条数 (#896, 同 Web talkOf): 引用了推送这篇那条消息 (reply.seq) 且没撤回的;
 * 一批推送不止一条时, 只算第一行是 "> 标题" 的 (聊这篇发出的消息带这一行, 同短讯详情)。
 */
fun feedTalkCounts(messages: List<ServerFrame.Msg>, all: List<FeedItem>): Map<String, Int> = feedTalkOf(messages, all).mapValues { it.value.size }

/** 每篇在群里被聊的消息 (#896 群里聊这条, 同 Web talkOf), 按时间先后; 规则见 feedTalkCounts。 */
fun feedTalkOf(messages: List<ServerFrame.Msg>, all: List<FeedItem>): Map<String, List<ServerFrame.Msg>> {
    val perSeq = all.groupingBy { it.seq }.eachCount()
    val replies = messages.filter { it.deleted == null && it.reply != null }.groupBy { it.reply!!.seq }
    return all.associate { e ->
        val single = (perSeq[e.seq] ?: 0) <= 1
        e.key to (replies[e.seq] ?: emptyList()).filter { single || it.text.startsWith("$FEED_QUOTE${e.title}") }.sortedBy { it.seq }
    }
}

/** 聊某一篇时消息第一行的引用前缀 (同 Web quoteLine 的 "> ")。 */
const val FEED_QUOTE = "> "

/** 父 Agent 给每件事的结论 (feed.heads, #732): 新推送的优先。 */
fun feedHeads(messages: List<ServerFrame.Msg>): Map<String, String> =
    feedHeadsOf(messages.sortedByDescending { it.seq }.map { m -> com.hengxin.aioa.proto.FeedRels.heads(m.feed?.let { f -> runCatching { JSONObject(f) }.getOrNull() }?.optJSONArray("heads")) })

/** 这次打开群, 返回上次打开的时刻 (0 = 第一次); 同 Web core/feed-seen.ts, 存在本机。 */
fun feedSeenTake(context: Context, group: String, now: Long = System.currentTimeMillis()): Long {
    val prefs = context.getSharedPreferences(SEEN_PREFS, Context.MODE_PRIVATE)
    val stored = if (prefs.contains("$group$SEEN_AT")) prefs.getLong("$group$SEEN_PREV", 0) to prefs.getLong("$group$SEEN_AT", 0) else null
    val next = feedSeenNext(stored, now)
    prefs.edit().putLong("$group$SEEN_PREV", next.first).putLong("$group$SEEN_AT", next.second).apply()
    return next.first
}

private const val SEEN_PREFS = "feed-seen"
private const val SEEN_PREV = ".prev"
private const val SEEN_AT = ".at"

/**
 * 本人在一个群的反馈信号 (#678, 切点 ui.feed.signal 的安卓 core: 实现, 同 Web core/feed-signals.ts): 打开群时取一次,
 * 改了先显示再写服务端, 失败退回; 以前只存本机的标记 (feed-marks) 取完后按本群出现过的条目搬上去, 搬完从本机删掉。
 */
class FeedSignals private constructor(private val app: Context, val group: String) : FeedMarkStore {
    private val map = HashMap<String, FeedFacts>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var loaded = false
    private var loading = false
    override var version by mutableIntStateOf(0)
        private set

    override fun facts(key: String): FeedFacts = map[key] ?: NONE
    override val moved = HashSet<String>()

    private fun put(key: String, f: FeedFacts) {
        map[key] = f
        version++
    }

    private suspend fun call(method: String, body: JSONObject? = null): ApiReply =
        withContext(Dispatchers.IO) { Api.call(app, method, listOf(Constants.FEED_SIGNALS_PATH), body, if (body == null) mapOf(QUERY_GROUP to group) else emptyMap()) }

    private fun putAll(r: ApiReply) {
        val arr = r.body?.optJSONArray(F_SIGNALS) ?: return
        for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { o -> put(o.optString(F_ITEM), factsOf(o)) }
    }

    /** 取本群的标记 (只取一次, 失败 toast 带重试), 再搬本机旧标记。 */
    fun load(keys: List<String>) {
        if (loaded) return migrate(keys)
        if (loading) return
        loading = true
        scope.launch {
            val r = call(GET)
            loading = false
            val err = r.error
            if (err != null) {
                kitToast("标记没取到: $err", error = true, retry = { load(keys) })
                return@launch
            }
            map.clear()
            putAll(r)
            loaded = true
            version++
            migrate(keys)
        }
    }

    private fun patch(key: String, f: FeedFacts): JSONObject = JSONObject().put(F_GROUP, group).put(F_ITEM, key)
        .put(F_STATE, f.state ?: JSONObject.NULL).put(F_LABEL, f.label ?: JSONObject.NULL).put(F_NOTE, f.note ?: JSONObject.NULL).put(F_REL, f.rel ?: JSONObject.NULL)

    override fun set(key: String, to: FeedFacts, done: (String?) -> Unit) {
        val before = facts(key)
        put(key, to.copy(openedAt = before.openedAt))
        scope.launch {
            val r = call(POST, JSONObject().put(F_PATCHES, JSONArray().put(patch(key, to))))
            val err = r.error
            if (err != null) put(key, before) else putAll(r)
            done(err)
        }
    }

    override fun opened(key: String) {
        val before = facts(key)
        if (before.openedAt != null) return
        put(key, before.copy(openedAt = System.currentTimeMillis()))
        scope.launch {
            val r = call(POST, JSONObject().put(F_PATCHES, JSONArray().put(JSONObject().put(F_GROUP, group).put(F_ITEM, key).put("opened", true))))
            if (r.error != null) put(key, before) else putAll(r)
        }
    }

    private fun migrate(keys: List<String>) {
        val prefs = app.getSharedPreferences(LEGACY_PREFS, Context.MODE_PRIVATE)
        if (prefs.all.isEmpty()) return
        val here = keys.toHashSet()
        val done = HashSet<String>()
        val patches = JSONArray()
        // 旧标记三个可以同时有, 新的只留一个: 用过 > 收藏 > 失效
        for ((old, state) in LEGACY_ORDER) {
            for (key in prefs.getStringSet(old, emptySet()).orEmpty()) {
                if (key !in here || !done.add(key) || facts(key).state != null) continue
                if (patches.length() < MAX_BATCH) patches.put(patch(key, facts(key).copy(state = state)))
            }
        }
        if (done.isEmpty()) return
        scope.launch {
            if (patches.length() > 0) {
                val r = call(POST, JSONObject().put(F_PATCHES, patches))
                if (r.error != null) return@launch
                putAll(r)
            }
            val edit = prefs.edit()
            for ((old) in LEGACY_ORDER) {
                val left = prefs.getStringSet(old, emptySet()).orEmpty().filter { it !in done }.toSet()
                if (left.isEmpty()) edit.remove(old) else edit.putStringSet(old, left)
            }
            edit.apply()
        }
    }

    companion object {
        private val NONE = FeedFacts()
        private const val GET = "GET"
        private const val POST = "POST"
        private const val QUERY_GROUP = "group"
        private const val F_SIGNALS = "signals"
        private const val F_PATCHES = "patches"
        private const val F_GROUP = "group"
        private const val F_ITEM = "item"
        private const val F_STATE = "state"
        private const val F_LABEL = "label"
        private const val F_NOTE = "note"
        private const val F_REL = "rel"
        private const val MAX_BATCH = 200
        private const val LEGACY_PREFS = "feed-marks"
        private val LEGACY_ORDER = listOf("used" to MARK_USED, "star" to MARK_STAR, "dead" to MARK_DEAD)
        private val all = HashMap<String, FeedSignals>()

        private fun JSONObject.str(k: String) = optString(k).ifEmpty { null }.takeUnless { isNull(k) }
        private fun factsOf(o: JSONObject) = FeedFacts(o.str(F_STATE), o.str(F_LABEL), o.str(F_NOTE), o.optLong("openedAt").takeIf { it > 0 }, o.str(F_REL))

        fun of(context: Context, group: String): FeedSignals = synchronized(all) { all.getOrPut(group) { FeedSignals(context.applicationContext, group) } }
    }
}
