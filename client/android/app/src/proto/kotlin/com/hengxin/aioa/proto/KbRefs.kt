package com.hengxin.aioa.proto

import org.json.JSONArray

/** 一条可点的知识库引用 (#953, 同协议 KbChip): 服务端核对过 ok 的议题。 */
data class KbChip(val room: String, val topic: Long, val title: String)

/** 气泡下一行要画的: 可点的引用与不可见的条数 (同协议 kbChips)。 */
data class KbChips(val shown: List<KbChip>, val hidden: Int) {
    val empty: Boolean get() = shown.isEmpty() && hidden == 0
}

/**
 * 知识库引用 (#953 第三切片, 同协议 kb.ts kbChips / kbHiddenText / KB_CHIP_LABEL): data.kb 是服务端按发消息的令牌核对过的 KbRef 数组。
 * ok 且是议题 (有群, 议题 id 与标题) 的去重后画成可点的 "引用 · 标题"; 其余只计数成 "另有 N 条引用不可见", 不露来源, id 与内容。
 */
object KbRefs {
    const val LABEL = "引用"
    fun hiddenText(n: Int): String = "另有 $n 条引用不可见"

    fun chips(raw: String?): KbChips {
        val arr = raw?.let { runCatching { JSONArray(it) }.getOrNull() } ?: return KbChips(emptyList(), 0)
        val shown = mutableListOf<KbChip>()
        val seen = HashSet<String>()
        var hidden = 0
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i)
            val room = o?.optString("room").orEmpty()
            val topic = o?.optLong("topic", 0L) ?: 0L
            val title = o?.optString("title").orEmpty()
            if (o != null && o.optBoolean("ok") && o.optString("source") == "topic" && room.isNotEmpty() && topic > 0 && title.isNotEmpty()) {
                if (seen.add("$room/$topic")) shown += KbChip(room, topic, title)
            } else hidden++
        }
        return KbChips(shown, hidden)
    }
}
