package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 聚合卡片 (#685, 切点 ui.message.card): 消息 data.card 的解码, 照协议 chat-ext.ts 的 parseMsgCard 移植 (服务端已校验, 这里只丢认不出的部件),
// 与 Web 读同一份样例 protocol/fixtures/msg-card/cards.json (MsgCardTest)
data class MsgCardStep(val name: String, val status: String, val summary: String? = null)
data class MsgCardMedia(val kind: String, val name: String? = null, val url: String? = null, val mime: String? = null, val size: Long? = null) {
    val image get() = kind == MsgCards.IMAGE
}

sealed interface MsgCardPart {
    data class Md(val text: String) : MsgCardPart
    data class Steps(val steps: List<MsgCardStep>) : MsgCardPart
    data class Media(val media: List<MsgCardMedia>) : MsgCardPart
    data class Note(val danger: Boolean, val text: String) : MsgCardPart
}

// 一段对话 (#861): 我那条 (user) 与 Agent 每条回复 (assistant) 各一段; 旧卡片没有段, 照 parts 画
data class MsgCardSeg(val id: String, val role: String, val who: String?, val at: Long?, val parts: List<MsgCardPart>) {
    val user get() = role == MsgCards.USER
}

data class MsgCard(val state: String, val parts: List<MsgCardPart>, val segs: List<MsgCardSeg> = emptyList())

object MsgCards {
    const val POINT = "ui.message.card"
    const val IMAGE = "image"
    const val RUNNING = "running"
    const val ERROR = "error"
    const val USER = "user"
    private val ROLES = setOf(USER, "assistant")
    private val STATES = setOf("going", "done", ERROR)
    private val STEP_STATUSES = setOf(RUNNING, "done", ERROR)
    private val URL = Regex("^(https?://|/(?!/))", RegexOption.IGNORE_CASE)

    private fun str(o: JSONObject?, k: String): String? = (o?.opt(k) as? String)?.trim()?.ifEmpty { null }
    private fun objs(a: JSONArray?): List<JSONObject> = a?.let { (0 until it.length()).mapNotNull(it::optJSONObject) }.orEmpty()

    private fun media(m: JSONObject): MsgCardMedia? {
        val url = str(m, "url")?.takeIf { URL.containsMatchIn(it) }
        val name = str(m, "name")
        if (url == null && name == null) return null
        val size = (m.opt("size") as? Number)?.toLong()?.takeIf { it >= 0 }
        return MsgCardMedia(if (str(m, "kind") == IMAGE) IMAGE else "file", name, url, str(m, "mime"), size)
    }

    private fun part(p: JSONObject): MsgCardPart? = when (p.optString("type")) {
        "markdown" -> (p.opt("text") as? String)?.takeIf { it.isNotBlank() }?.let { MsgCardPart.Md(it) }
        "note" -> str(p, "text")?.let { MsgCardPart.Note(p.optString("tone") == "danger", it) }
        "steps" -> objs(p.optJSONArray("steps")).mapNotNull { s ->
            str(s, "name")?.let { MsgCardStep(it, str(s, "status")?.takeIf { st -> st in STEP_STATUSES } ?: "done", str(s, "summary")) }
        }.ifEmpty { null }?.let { MsgCardPart.Steps(it) }
        "media" -> objs(p.optJSONArray("media")).mapNotNull(::media).ifEmpty { null }?.let { MsgCardPart.Media(it) }
        else -> null
    }

    private fun seg(s: JSONObject): MsgCardSeg? {
        val id = str(s, "id") ?: return null
        val role = str(s, "role")?.takeIf { it in ROLES } ?: return null
        val parts = s.optJSONArray("parts") ?: return null
        return MsgCardSeg(id, role, str(s.optJSONObject("who"), "name"), (s.opt("at") as? Number)?.toLong(), objs(parts).mapNotNull(::part))
    }

    /** 读 data.card: 形状不对给 null (退回普通消息), 认不出的部件与段丢掉。 */
    fun parse(o: JSONObject?): MsgCard? {
        val state = str(o, "state")?.takeIf { it in STATES } ?: return null
        val parts = o?.optJSONArray("parts") ?: return null
        return MsgCard(state, objs(parts).mapNotNull(::part), objs(o?.optJSONArray("segs")).mapNotNull(::seg))
    }

    /** 折叠的操作组标题, 同 Web MsgCard.tsx。 */
    fun stepsTitle(steps: List<MsgCardStep>): String = "${steps.size} 步操作"

    /** 折叠时的次行: 有进行中写几步进行中, 否则有出错写几步出错, 都没有不写。 */
    fun stepsSummary(steps: List<MsgCardStep>): String? {
        val running = steps.count { it.status == RUNNING }
        val failed = steps.count { it.status == ERROR }
        return when {
            running > 0 -> "$running 步进行中"
            failed > 0 -> "$failed 步出错"
            else -> null
        }
    }
}
