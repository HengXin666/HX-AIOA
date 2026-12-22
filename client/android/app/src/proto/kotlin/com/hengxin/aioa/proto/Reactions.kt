package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 消息表情反应 (#999, 同协议 reaction.ts 与 Web core/react-model.ts): 解码, 乐观切换, 谁贴了的文字; 不碰网络与安卓

data class ReactUser(val id: String, val name: String)

data class Reaction(val emoji: String, val users: List<ReactUser>) {
    val count: Int get() = users.size
    fun mine(me: String?): Boolean = me != null && users.any { it.id == me }
}

/** reaction 推送帧 { t, channel, seq, reactions }: raw 是 reactions 原文, 取消到空时为 null。 */
data class ReactionFrame(val channel: String, val seq: Long, val raw: String?)

object Reactions {
    const val FRAME = "reaction"
    const val PATH = "reactions"
    const val QUERY_EMOJI = "emoji"
    const val KEY = "reactions"
    // 快捷表情: 同 Web QUICK_EMOJI, 对标 Telegram 长按那一排
    val QUICK = listOf("👍", "❤️", "😂", "🎉", "👀", "🙏")
    const val MAX_NAMES = 10
    const val YOU = "你"
    const val WHO_TITLE = "谁贴了"

    /** 服务端给的可能缺字段: 丢掉没有表情或没人的, 名字缺了用 id 顶。 */
    fun parse(raw: String?): List<Reaction> {
        val arr = raw?.let { runCatching { JSONArray(it) }.getOrNull() } ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val emoji = o.optString("emoji")
            val u = o.optJSONArray("users")
            val users = (0 until (u?.length() ?: 0)).mapNotNull { j ->
                u!!.optJSONObject(j)?.let { x -> x.optString("id").takeIf { it.isNotEmpty() }?.let { id -> ReactUser(id, x.optString("name").ifEmpty { id }) } }
            }
            if (emoji.isEmpty() || users.isEmpty()) null else Reaction(emoji, users)
        }
    }

    /** 写回原文; 空列表回 null (同服务端: 没人贴时没有这个字段)。 */
    fun toRaw(list: List<Reaction>): String? {
        if (list.isEmpty()) return null
        val arr = JSONArray()
        list.forEach { r -> arr.put(JSONObject().put("emoji", r.emoji).put("users", JSONArray(r.users.map { JSONObject().put("id", it.id).put("name", it.name) }))) }
        return arr.toString()
    }

    fun frame(o: JSONObject): ReactionFrame? {
        val seq = o.optLong("seq")
        if (seq <= 0) return null
        return ReactionFrame(o.optString("channel"), seq, o.optJSONArray(KEY)?.takeIf { it.length() > 0 }?.toString())
    }

    /** 这一下是贴 (真) 还是取消。 */
    fun willAdd(list: List<Reaction>, emoji: String, me: String): Boolean = list.none { it.emoji == emoji && it.mine(me) }

    /** 点一下: 贴过就取消, 没贴过就贴上 (同协议 applyReaction); 不改原列表。 */
    fun toggle(list: List<Reaction>, emoji: String, me: ReactUser): List<Reaction> {
        val at = list.indexOfFirst { it.emoji == emoji }
        if (at < 0) return list + Reaction(emoji, listOf(me))
        val r = list[at]
        val users = if (r.mine(me.id)) r.users.filter { it.id != me.id } else r.users + me
        return if (users.isEmpty()) list.filterIndexed { i, _ -> i != at } else list.mapIndexed { i, x -> if (i == at) Reaction(emoji, users) else x }
    }

    /** "小明, 你 贴了 👍"; 人多时 "等 N 人"。 */
    fun whoLine(r: Reaction, me: String?): String {
        val names = r.users.take(MAX_NAMES).joinToString(", ") { if (it.id == me) YOU else it.name }
        val more = if (r.count > MAX_NAMES) " 等 ${r.count} 人" else ""
        return "$names$more 贴了 ${r.emoji}"
    }

    /** 一列消息里按 seq 换上 reactions (帧, 回包, 重拉的历史共用); 没这条或没变时原样返回同一列表。 */
    fun <T> replace(list: List<T>, seq: Long, raw: String?, seqOf: (T) -> Long, rawOf: (T) -> String?, with: (T, String?) -> T): List<T> {
        val i = list.indexOfFirst { seqOf(it) == seq }
        if (i < 0 || rawOf(list[i]) == raw) return list
        return list.toMutableList().also { it[i] = with(it[i], raw) }
    }

    /** 重拉历史: 已有的同 seq 一律以新拉到的为准, 新的没带 reactions 就清掉 (同服务端: 没人贴时没有这个字段)。 */
    fun <T> refetched(list: List<T>, fresh: List<T>, seqOf: (T) -> Long, rawOf: (T) -> String?, with: (T, String?) -> T): List<T> =
        fresh.fold(list) { acc, m -> replace(acc, seqOf(m), rawOf(m), seqOf, rawOf, with) }

    /** 消息库附加列 (JSON 对象) 里换上新的 reactions; raw 为 null 时去掉。 */
    fun withExtra(extra: String?, raw: String?): String? {
        val o = extra?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
        val arr = raw?.let { runCatching { JSONArray(it) }.getOrNull() }?.takeIf { it.length() > 0 }
        if (arr == null) o.remove(KEY) else o.put(KEY, arr)
        return if (o.length() == 0) null else o.toString()
    }
}
