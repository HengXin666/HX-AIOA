package com.hengxin.aioa.ui.chat

import org.json.JSONArray
import org.json.JSONObject

// 议题卡结构化字段 (#2423, 同协议 protocol/src/v1/topic-fields.ts): 状态, 负责人租约, 验收, 交付, 原话; 系统只读这些, 不解析 "现在"

enum class TopicStage(val wire: String, val text: String) {
    Doing("doing", "在做"), WaitOwner("wait_owner", "等主人"), WaitExternal("wait_external", "等外部"), Verify("verify", "待验收"), Closed("closed", "已结");

    companion object { fun of(s: String?): TopicStage? = entries.firstOrNull { it.wire == s } }
}

/** lease 是租约到期时刻 (0 没设租约); parent 是过期后交回给谁。 */
data class TopicOwner(val id: String, val name: String, val lease: Long, val parent: String? = null)

/** 验收的结果来自哪个协作线程结论 (#2548, 同协议 TopicAcceptVia): 线程 id, 那条 accept 的 seq, 写的人的显示名。 */
data class TopicAcceptVia(val thread: String, val seq: Long, val name: String? = null)

/** by / at: 谁, 何时写的 passes; via: 来自哪个协作线程结论。 */
data class TopicAccept(val id: String, val text: String, val passes: String, val by: String? = null, val evidence: String? = null, val at: Long = 0, val via: TopicAcceptVia? = null) {
    val passText: String get() = TopicTrack.PASS_TEXT[passes] ?: passes
}

data class TopicDelivery(val kind: String, val ref: String, val state: String, val at: Long, val url: String? = null) {
    val kindText: String get() = TopicTrack.DELIVERY_TEXT[kind] ?: kind
}

data class TopicSource(val room: String, val seq: Long, val quote: String, val by: String)

/** 证据链的一环: ok 为假是缺环 (标红), text 写缺什么。 */
data class TopicChainLink(val key: String, val label: String, val ok: Boolean, val text: String)

data class TopicTrackData(
    val state: TopicStage? = null,
    val owner: TopicOwner? = null,
    val acceptance: List<TopicAccept> = emptyList(),
    val delivery: List<TopicDelivery> = emptyList(),
    val source: List<TopicSource> = emptyList(),
    val lastProgressAt: Long = 0,
    val budget: TopicBudget? = null,
)

/** 议题预算 (同协议 TopicBudget): turns 轮数上限, used 已用; 0 是没设。 */
data class TopicBudget(val turns: Int, val usedTurns: Int)

object TopicTrack {
    // 切点 ui.topic.card.chain (两端同名, core 是协议 topicChain)
    const val POINT_CHAIN = "ui.topic.card.chain"
    const val UNSET = "未填"
    const val TEST = "test"
    const val PASS_YES = "yes"
    const val TEST_FAILED = "failed"
    val PASS_TEXT = mapOf(PASS_YES to "通过", "no" to "未过", "unknown" to "未验")
    val DELIVERY_TEXT = linkedMapOf("pr" to "PR", "commit" to "提交", "deploy" to "部署", TEST to "实测")
    private const val MINUTE = 60_000L

    fun parse(o: JSONObject): TopicTrackData = TopicTrackData(
        state = TopicStage.of(o.optString("state")),
        owner = o.optJSONObject("owner")?.let { w -> w.optString("id").ifEmpty { null }?.let { TopicOwner(it, w.optString("name").ifEmpty { it }, w.optLong("lease"), w.optString("parent").ifEmpty { null }) } },
        acceptance = objs(o.optJSONArray("acceptance")) { a -> a.optString("id").ifEmpty { null }?.let { TopicAccept(it, a.optString("text"), a.optString("passes", "unknown"), a.optString("by").ifEmpty { null }, a.optString("evidence").ifEmpty { null }, a.optLong("at"), via(a.optJSONObject("via"))) } },
        delivery = objs(o.optJSONArray("delivery")) { d -> d.optString("ref").ifEmpty { null }?.let { TopicDelivery(d.optString("kind"), it, d.optString("state"), d.optLong("at"), d.optString("url").ifEmpty { null }) } },
        source = objs(o.optJSONArray("source")) { s -> s.optLong("seq").takeIf { it > 0 }?.let { TopicSource(s.optString("room"), it, s.optString("quote"), s.optString("by")) } },
        lastProgressAt = o.optLong("lastProgressAt"),
        budget = o.optJSONObject("budget")?.let { b -> TopicBudget(b.optInt("turns"), b.optJSONObject("used")?.optInt("turns") ?: 0) },
    )

    private fun via(v: JSONObject?): TopicAcceptVia? = v?.optString("thread")?.ifEmpty { null }?.let { t -> v.optLong("seq").takeIf { it > 0 }?.let { TopicAcceptVia(t, it, v.optString("name").ifEmpty { null }) } }

    /** 一条验收的来源一句 (同协议 acceptanceSource; 时间由调用方接在后面): 谁验的, 来自哪个协作线程结论。 */
    fun acceptSource(a: TopicAccept): String {
        val who = a.via?.name?.ifEmpty { null } ?: a.by
        return listOfNotNull(who?.let { "验证: $it" }, a.via?.let { "来自协作 ${it.thread} 接受 #${it.seq}" }).joinToString(" · ")
    }

    /** 证据链 (同协议 topicChain): 原话 → 验收 → 负责人 → 交付 → 实测。 */
    fun chain(t: TopicTrackData, now: Long): List<TopicChainLink> {
        val yes = t.acceptance.count { it.passes == PASS_YES }
        val total = t.acceptance.size
        val done = t.delivery.filter { it.kind != TEST }
        val tests = t.delivery.filter { it.kind == TEST }
        val o = t.owner
        val over = if (o != null && o.lease > 0 && o.lease <= now) now - o.lease else -1L
        val kinds = DELIVERY_TEXT.keys.filter { it != TEST }.mapNotNull { k -> done.count { it.kind == k }.takeIf { it > 0 }?.let { "${DELIVERY_TEXT[k]} $it" } }
        return listOf(
            TopicChainLink("source", "原话", t.source.isNotEmpty(), if (t.source.isNotEmpty()) "${t.source.size} 句原话" else "没挂原话"),
            TopicChainLink("acceptance", "验收", total > 0 && yes == total, if (total > 0) "验收 $yes/$total 通过" else "没写验收"),
            TopicChainLink("owner", "负责人", o != null && over < 0, when { o == null -> "没有负责人"; over >= 0 -> "负责人租约已过期 ${maxOf(1L, Math.round(over.toDouble() / MINUTE))} 分钟"; else -> o.name }),
            TopicChainLink("delivery", "交付", done.isNotEmpty(), if (kinds.isNotEmpty()) kinds.joinToString(" · ") else "无 PR"),
            TopicChainLink(TEST, "实测", tests.any { it.state != TEST_FAILED }, if (tests.isNotEmpty()) "实测 ${tests.size}" else "未实测"),
        )
    }

    /** 改卡记录里结构化字段的值 (同协议 trackValueText)。 */
    fun valueText(f: TopicField, v: Any?): String? = when (f) {
        TopicField.State -> TopicStage.of(v?.toString())?.text ?: v?.toString()
        TopicField.Owner -> (v as? JSONObject)?.optString("name")
        TopicField.Acceptance -> (v as? JSONArray)?.let { a -> val l = objs(a) { it.optString("passes") }; "${l.size} 条, ${l.count { it == PASS_YES }} 条通过" }
        TopicField.Delivery -> (v as? JSONArray)?.let { a -> objs(a) { "${DELIVERY_TEXT[it.optString("kind")] ?: it.optString("kind")} ${it.optString("ref")} [${it.optString("state")}]" }.joinToString(", ") }
        TopicField.Source -> (v as? JSONArray)?.let { a -> objs(a) { "#${it.optLong("seq")}" }.joinToString(" ") }
        TopicField.Budget -> (v as? JSONObject)?.toString()
        else -> null
    }

    private fun <T> objs(a: JSONArray?, f: (JSONObject) -> T?): List<T> = (0 until (a?.length() ?: 0)).mapNotNull { i -> a?.optJSONObject(i)?.let(f) }
}
