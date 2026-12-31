package com.hengxin.aioa.proto

import org.json.JSONObject

// "需要我" 的分诊存服务端 (#2426, 照协议 need-me.ts 移植): 部署设置的一个键, 一端处理掉另一端经 settings 帧同步消失; 单测 NeedMeTest 逐字核对协议
const val NEED_ME_TRIAGE_SETTING = "needMeTriage"
const val NEED_ME_TRIAGE_MAX = 300
const val NEED_ME_EVENT_PREFIX = "e:"
const val NEED_ME_KIND_TASK = "task"
const val NEED_ME_KIND_EVENT = "event"
private const val ACT_DONE = "done"
private const val ACT_LATER = "later"

/** 分诊表的一项: act 是 done 或 later, at 是分诊时间, until 是 later 到期。 */
data class NeedMeMark(val act: String, val at: Long, val until: Long? = null)

object NeedMeTriage {
    /** 设置里的分诊表: 只收合法项, 超过上限留最新的 (同协议 parseNeedMeTriage)。 */
    fun parse(raw: JSONObject?): Map<String, NeedMeMark> {
        if (raw == null) return emptyMap()
        val rows = raw.keys().asSequence().mapNotNull { id ->
            val m = raw.optJSONObject(id) ?: return@mapNotNull null
            val act = m.optString("act")
            val at = m.optLong("at")
            if ((act != ACT_DONE && act != ACT_LATER) || at <= 0) return@mapNotNull null
            id to NeedMeMark(act, at, m.optLong("until").takeIf { it > 0 })
        }.sortedByDescending { it.second.at }.take(NEED_ME_TRIAGE_MAX)
        return rows.toMap()
    }

    /** 记几笔 "处理掉", 返回要写回设置的整份。 */
    fun withDone(cur: Map<String, NeedMeMark>, ids: Collection<String>, now: Long): Map<String, NeedMeMark> {
        val next = cur.toMutableMap()
        ids.forEach { next[it] = NeedMeMark(ACT_DONE, now) }
        return next.entries.sortedByDescending { it.value.at }.take(NEED_ME_TRIAGE_MAX).associate { it.key to it.value }
    }

    fun toJson(t: Map<String, NeedMeMark>): JSONObject = JSONObject().apply {
        t.forEach { (id, m) -> put(id, JSONObject().put("act", m.act).put("at", m.at).apply { m.until?.let { put("until", it) } }) }
    }

    /** 事件 id 被处理掉了吗 (同 Web core/seen.ts)。 */
    fun eventDone(t: Map<String, NeedMeMark>, eventId: String): Boolean = t["$NEED_ME_EVENT_PREFIX$eventId"]?.act == ACT_DONE
}

/** 服务端 GET /need-me 的一件 (#2502, 同协议 NeedMeItem): id 带前缀 t: e: g: a: m:, 两端按它对上本机快照。 */
data class NeedMeItem(val id: String, val kind: String, val title: String, val at: Long, val channel: String? = null, val topic: Int? = null) {
    /** 去掉前缀的原 id (任务 id, 事件 id)。 */
    val raw: String get() = id.substringAfter(':')
}

object NeedMeList {
    /** 解析 { items: [...] }; 不合法的项跳过; 没有 items 数组返回 null (老服务端没有这个接口时回落本机算)。 */
    fun parse(body: JSONObject?): List<NeedMeItem>? {
        val arr = body?.optJSONArray("items") ?: return null
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id")
            val kind = o.optString("kind")
            if (id.isEmpty() || kind.isEmpty()) return@mapNotNull null
            NeedMeItem(id, kind, o.optString("title"), o.optLong("at"), o.optString("channel").ifEmpty { null }, if (o.has("topic")) o.optInt("topic") else null)
        }
    }
}
