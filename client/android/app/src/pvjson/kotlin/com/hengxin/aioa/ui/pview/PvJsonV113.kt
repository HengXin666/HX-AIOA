package com.hengxin.aioa.ui.pview

import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvAvatarRef
import com.hengxin.aioa.kit.PvChartSeries
import com.hengxin.aioa.kit.PvLead
import com.hengxin.aioa.kit.PvMeterSeg
import com.hengxin.aioa.kit.PvNode
import com.hengxin.aioa.kit.PvSearch
import com.hengxin.aioa.kit.PvSeg
import com.hengxin.aioa.kit.PvSegItem
import com.hengxin.aioa.kit.PvStep
import com.hengxin.aioa.kit.PvTimelineItem
import com.hengxin.aioa.kit.PvV113
import org.json.JSONArray
import org.json.JSONObject

// 插件界面 1.13 (协议 plugin-view-v113.ts) 的解析: 新节点, 行首 lead, 动作的对象形确认 ask; 认不出的节点回 null (整页不挂)
private const val K_LABEL = "label"
private const val K_TONE = "tone"
private const val K_ITEMS = "items"
private const val K_VALUE = "value"
private const val K_TITLE = "title"
private const val K_ICON = "icon"
private const val K_ACTION = "action"
private const val K_EMPTY = "empty"
private const val K_SEG = "segmented"
private const val Q = "?"

private fun JSONObject.str(k: String): String? = if (has(k) && !isNull(k)) optString(k) else null
private fun JSONObject.int(k: String): Int? = if (has(k) && !isNull(k)) optInt(k).takeIf { it > 0 } else null
private fun <T> JSONArray?.objs(fn: (JSONObject) -> T?): List<T> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it)?.let(fn) }
private fun JSONArray?.strs(): List<String> = if (this == null) emptyList() else (0 until length()).map { optString(it) }
private fun JSONArray?.floats(): List<Float> = if (this == null) emptyList() else (0 until length()).map { optDouble(it).toFloat() }

/** 动作回包的提示 (1.13 toastx, 协议 ViewReplyV113): 一句话, 语气, 一个撤销动作; rich 为真才算 1.13 回执。 */
data class PvToast(val text: String, val tone: String? = null, val undo: PvAction? = null) {
    val rich get() = tone != null || undo != null
    // 同 Web toastKind: 只有危险是出错样式; 安卓 kitToast 没有警告与提示两档, 其余照成功画
    val error get() = tone == "danger"
}

object PvJsonV113 {
    /** 回包里的 toast; 没有或是空串回 null。 */
    fun toast(body: JSONObject?): PvToast? {
        val text = body?.str("toast")?.ifEmpty { null } ?: return null
        return PvToast(text, body.str(K_TONE), PvJson.action(body.optJSONObject("undo")))
    }

    /** ask 折成的字符串确认 (同协议 downAsk: 问句在前, confirmParts 拆得回标题与说明)。 */
    data class Ask(val confirm: String, val yes: String?, val tone: String?)

    fun ask(a: JSONObject): Ask? {
        val q = a.optJSONObject("ask") ?: return null
        val t = q.optString(K_TITLE).let { if (it.endsWith(Q)) it else "$it$Q" }
        return Ask(q.str("text")?.let { "$t $it" } ?: t, q.str("yes"), q.str(K_TONE))
    }

    fun lead(o: JSONObject?): PvLead? = when {
        o == null -> null
        o.str(K_ICON) != null -> PvLead.Glyph(o.optString(K_ICON))
        o.optJSONObject("avatar") != null -> o.getJSONObject("avatar").let { PvLead.Avatar(it.str("uid"), it.optString("name")) }
        o.str("dot") != null -> PvLead.Tone(o.optString("dot"))
        else -> null
    }

    private fun seg(o: JSONObject?): PvSeg? {
        o ?: return null
        val act = PvJson.action(o.optJSONObject(K_ACTION)) ?: return null
        return PvSeg(o.optString("id"), o.optJSONArray(K_ITEMS).objs { PvSegItem(it.optString(K_VALUE), it.optString(K_LABEL), it.str(K_ICON), it.str("count")) }, act, o.str(K_VALUE), o.str(K_LABEL))
    }

    private fun search(o: JSONObject?): PvSearch? {
        o ?: return null
        return PvJson.action(o.optJSONObject(K_ACTION))?.let { PvSearch(o.optString("id"), it, o.str("placeholder"), o.str(K_VALUE)) }
    }

    private fun timeline(o: JSONObject): PvTimelineItem? = PvJson.time(o.optJSONObject("time"))?.let {
        PvTimelineItem(o.optString("id"), it, o.optString(K_TITLE), o.str("text"), o.str(K_TONE), o.str(K_ICON), o.str("who"))
    }

    fun node(o: JSONObject): PvNode? = when (o.optString("t")) {
        "metric" -> PvV113.Metric(o.optString(K_LABEL), o.optString(K_VALUE), o.str("unit"), o.optJSONObject("delta")?.let(PvJson::badge), o.optJSONArray("spark").floats(), o.str("hint"), o.str(K_TONE))
        "meter" -> PvV113.Meter(
            o.optDouble(K_VALUE).toFloat(), if (o.has("max")) o.optDouble("max").toFloat() else null, o.str(K_LABEL), o.str(K_TONE),
            o.optJSONArray("segments").objs { PvMeterSeg(it.optDouble(K_VALUE).toFloat(), it.str(K_TONE), it.str(K_LABEL)) },
        )
        "status" -> PvV113.Status(o.optString("text"), o.str(K_TONE), o.optBoolean("live"), o.str("hint"))
        "badges" -> PvV113.Badges(o.optJSONArray(K_ITEMS).objs(PvJson::badge))
        K_SEG -> seg(o)?.let { PvV113.Segmented(it) }
        "kbd" -> PvV113.Kbd(o.optJSONArray("keys").strs(), o.str(K_LABEL))
        "code" -> PvV113.Code(o.optString("code"), o.str("lang"), o.str(K_TITLE), o.int("maxLines"), if (o.has("copy")) o.optBoolean("copy") else true)
        "copy" -> PvV113.Copy(o.optString(K_LABEL), o.optString(K_VALUE), o.optBoolean("mask"))
        "timeline" -> PvV113.Timeline(o.optJSONArray(K_ITEMS).objs(::timeline), o.int("peek"), o.str(K_EMPTY))
        "steps" -> PvV113.Steps(o.optJSONArray(K_ITEMS).objs { PvStep(it.optString("id"), it.optString(K_TITLE), it.optString("status"), it.str("note")) })
        "avatars" -> PvV113.Avatars(o.optJSONArray(K_ITEMS).objs { PvAvatarRef(it.str("uid"), it.optString("name")) }, o.int("max"), o.str(K_LABEL))
        "chart" -> PvV113.Chart(
            o.optString("kind"), o.optJSONArray("labels").strs(),
            o.optJSONArray("series").objs { PvChartSeries(it.optString("name"), it.optJSONArray("values").floats(), if (it.has("series")) it.optInt("series") else null) },
            o.str("unit"), o.int("height"), o.str(K_TITLE),
        )
        "md" -> PvV113.Md(o.optString("text"))
        "toolbar" -> PvV113.Toolbar(o.optJSONArray("actions").objs(PvJson::action), seg(o.optJSONObject(K_SEG)), search(o.optJSONObject("search")))
        "columns" -> PvV113.Columns(o.optInt("cols", 2), PvJson.nodes(o.optJSONArray("nodes")))
        else -> null
    }
}
