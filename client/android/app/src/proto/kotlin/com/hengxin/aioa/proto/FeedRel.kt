package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 关联与依据 (#732, 同协议 feed-rel.ts): 一条挂在主人哪件事上, 凭什么; 服务端已校验, 这里只解码, 强 / 弱由依据推出

/** 一条依据: kind 是 repo / issue / signal / src, url 可选。 */
data class FeedBasis(val kind: String, val label: String, val text: String? = null, val url: String? = null)

/** goal 是事的名字, kind 是 project / idea, because 是一句为什么。 */
data class FeedRel(val goal: String, val kind: String, val area: String?, val because: String, val basis: List<FeedBasis>) {
    /** 至少一条依据来自主人自己是强, 只有原站是弱。 */
    val strong: Boolean get() = basis.any { it.kind != FeedRels.BASIS_SRC }
}

object FeedRels {
    const val KIND_PROJECT = "project"
    const val KIND_IDEA = "idea"
    const val BASIS_SRC = "src"
    val KIND_TEXT = mapOf(KIND_PROJECT to "项目", KIND_IDEA to "点子")
    val BASIS_TEXT = mapOf("repo" to "你的仓库", "issue" to "你的 issue", "signal" to "你的反馈", BASIS_SRC to "原站")
    private val KINDS = KIND_TEXT.keys
    const val STRONG = "强"
    const val WEAK = "可能相关"
    /** 反馈信号的 rel 值与文字 (协议 FEED_SIGNAL_RELS, FEED_REL_WRONG)。 */
    const val SIGNAL_WRONG = "wrong"
    const val WRONG = "关联错了"

    private fun JSONObject.s(k: String) = optString(k).trim().ifEmpty { null }

    fun basisLabel(rel: FeedRel): String = "依据 ${rel.basis.size}"

    fun strength(rel: FeedRel): String = if (rel.strong) STRONG else WEAK

    /** 条目的 rel; 缺字段或认不出的种类时 null (界面照旧画 why)。 */
    fun rel(o: JSONObject?): FeedRel? {
        o ?: return null
        val goal = o.s("goal") ?: return null
        val kind = o.s("kind")?.takeIf { it in KINDS } ?: return null
        val because = o.s("because") ?: return null
        val arr = o.optJSONArray("basis") ?: return null
        val basis = (0 until arr.length()).mapNotNull { i ->
            arr.optJSONObject(i)?.let { b -> b.s("kind")?.takeIf { it in BASIS_TEXT }?.let { k -> b.s("label")?.let { l -> FeedBasis(k, l, b.s("text"), b.s("url")) } } }
        }
        if (basis.isEmpty()) return null
        return FeedRel(goal, kind, o.s("area"), because, basis)
    }

    /** feed.heads: 每件事一句结论。 */
    fun heads(a: JSONArray?): List<Pair<String, String>> = a?.let { arr ->
        (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let { h -> h.s("goal")?.let { g -> h.s("text")?.let { t -> g to t } } } }
    }.orEmpty()
}
