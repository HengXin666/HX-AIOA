package com.hengxin.aioa.ui.feed

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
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

/** 群里所有条目, 新的在前; 同 key 只留最新一次推送。 */
fun feedItems(messages: List<ServerFrame.Msg>, tags: List<FeedTag> = DEFAULT_TAGS): List<FeedItem> {
    val seen = HashSet<String>()
    return messages.sortedByDescending { it.seq }.flatMap { feedOf(it, tags) }.filter { seen.add(it.key) }
}

/** 本机的标记: 用过了, 我标的失效, 收藏, 存 SharedPreferences。界面读 version 重组。 */
class FeedMarks(context: Context) : FeedMarkStore {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val sets = KEYS.associateWith { prefs.getStringSet(it, emptySet()).orEmpty().toMutableSet() }
    override var version by mutableIntStateOf(0)
        private set

    override fun has(set: String, key: String) = key in sets.getValue(set)

    override fun toggle(set: String, key: String) {
        val s = sets.getValue(set)
        if (!s.remove(key)) s.add(key)
        if (s.size > MAX_KEYS) s.retainAll(s.toList().takeLast(MAX_KEYS).toSet())
        prefs.edit().putStringSet(set, s.toSet()).apply()
        version++
    }

    companion object {
        const val USED = MARK_USED
        const val DEAD = MARK_DEAD
        const val STAR = MARK_STAR
        private val KEYS = listOf(USED, DEAD, STAR)
        private const val PREFS = "feed-marks"
        private const val MAX_KEYS = 1000

        @Volatile private var inst: FeedMarks? = null
        fun of(context: Context): FeedMarks = inst ?: synchronized(this) { inst ?: FeedMarks(context.applicationContext).also { inst = it } }
    }
}
