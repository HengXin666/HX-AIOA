package com.hengxin.aioa.proto

import org.json.JSONObject

// 协作线程在议题消息流里折叠 (#2595, 切点 ui.topic.thread.fold): 照协议 thread-fold.ts 移植。线程的每一步 (data.thread, 升级 "escalate" 除外) 与云 Agent
// 接着线程回的回合卡 (data.threadReply) 只留在线程里; 议题流里每条线程最多一行 "t7 新回复 · 打开线程", 画在它最新一条的位置, 点开是线程弹层
sealed interface ThreadFoldRow<out T> {
    data class Msg<T>(val msg: T) : ThreadFoldRow<T>
    data class Fold(val thread: String, val n: Int, val seq: Long, val text: String) : ThreadFoldRow<Nothing>
}

object ThreadFold {
    const val POINT = "ui.topic.thread.fold"
    const val OPEN = "打开线程"
    // 线程弹层里接着线程回的回合卡那几条的小标 (群里的回复)
    const val REPLY = "回复"
    private const val ESCALATE = "escalate"

    /** 折叠行的字 (同协议 threadFoldText): 多于一条写条数。 */
    fun text(id: String, n: Int): String = "$id ${if (n > 1) "$n 条" else ""}新回复 · $OPEN"

    /** 消息 data 里它属于哪条线程 (同协议 threadOfMsg): 线程步骤 (升级除外) 或 threadReply; 不是的给 null。 */
    fun threadOf(data: JSONObject?): String? {
        if (data == null) return null
        data.optJSONObject("thread")?.let { t -> t.optString("id").takeIf { it.isNotEmpty() && t.optString("kind") != ESCALATE }?.let { return it } }
        return data.optJSONObject("threadReply")?.optString("id")?.takeIf { it.isNotEmpty() }
    }

    /** 切点 ui.topic.thread.fold 的 core, 同协议 threadFold: 每条线程一行画在它最新一条的位置, 其余原样。 */
    fun <T> fold(items: List<T>, seqOf: (T) -> Long, threadOf: (T) -> String?): List<ThreadFoldRow<T>> {
        val last = HashMap<String, Int>()
        val count = HashMap<String, Int>()
        items.forEachIndexed { i, m -> threadOf(m)?.let { t -> last[t] = i; count[t] = (count[t] ?: 0) + 1 } }
        return items.mapIndexedNotNull { i, m ->
            when (val t = threadOf(m)) {
                null -> ThreadFoldRow.Msg(m)
                else -> if (last[t] == i) ThreadFoldRow.Fold(t, count[t]!!, seqOf(m), text(t, count[t]!!)) else null
            }
        }
    }
}
