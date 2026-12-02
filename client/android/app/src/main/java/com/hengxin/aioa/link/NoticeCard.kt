package com.hengxin.aioa.link

import com.hengxin.aioa.proto.EventAction
import com.hengxin.aioa.proto.Envelope
import com.hengxin.aioa.proto.LiveInfo
import com.hengxin.aioa.proto.NoticeAct
import org.json.JSONArray
import org.json.JSONObject

/**
 * 插件通知卡 (#223): 实时通知, 带按钮的提醒, 定时本机提醒共用的画法输入; 本机提醒把它存成 JSON, 到点再画。
 * id 是事件 id (去重更新时不变), 用作通知 tag; plugin 是插件通知群的插件 (槽) 名, 用来分渠道。
 */
data class NoticeCard(
    val id: String,
    val ts: Long,
    val title: String,
    val text: String?,
    val source: String,
    val plugin: String?,
    val open: String?,
    val url: String?,
    val live: LiveInfo?,
    val actions: List<EventAction>,
) {
    fun toJson(): JSONObject = JSONObject().put(K_ID, id).put(K_TS, ts).put(K_TITLE, title).put(K_TEXT, text).put(K_SOURCE, source)
        .put(K_PLUGIN, plugin).put(K_OPEN, open).put(K_URL, url)
        .put(K_ACTIONS, JSONArray(actions.map(::actionJson)))

    companion object {
        private const val K_ID = "id"
        private const val K_TS = "ts"
        private const val K_TITLE = "title"
        private const val K_TEXT = "text"
        private const val K_SOURCE = "source"
        private const val K_PLUGIN = "plugin"
        private const val K_OPEN = "open"
        private const val K_URL = "url"
        private const val K_ACTIONS = "actions"
        private const val K_LABEL = "label"
        private const val K_STYLE = "style"
        private const val K_VIEW = "view"
        private const val K_ARGS = "args"
        private const val K_INPUT = "input"
        private val PLUGIN_GROUP = Regex("(?:^|:)plugin-([\\w.-]+)$")

        fun of(ev: Envelope): NoticeCard = NoticeCard(
            ev.id, ev.ts, ev.title, ev.summary, ev.source.name, ev.channel?.let { PLUGIN_GROUP.find(it)?.groupValues?.get(1) },
            ev.open, ev.url, ev.live, ev.actions,
        )

        // 本机提醒到点时只画结束态 (不常驻, 不带进度)
        fun parse(o: JSONObject): NoticeCard = NoticeCard(
            o.getString(K_ID), o.optLong(K_TS), o.optString(K_TITLE), o.str(K_TEXT), o.optString(K_SOURCE), o.str(K_PLUGIN), o.str(K_OPEN), o.str(K_URL), null,
            o.optJSONArray(K_ACTIONS)?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it)?.let(::action) } }.orEmpty(),
        )

        /** 只留带插件动作的按钮, 存进消息库给聊天气泡用; 没有返回 null。 */
        fun actsJson(list: List<EventAction>): String? = list.filter { it.act != null }.takeIf { it.isNotEmpty() }?.let { JSONArray(it.map(::actionJson)).toString() }

        fun parseActs(raw: String): List<EventAction> = runCatching {
            val a = JSONArray(raw)
            (0 until a.length()).mapNotNull { a.optJSONObject(it)?.let(::action) }
        }.getOrDefault(emptyList())

        private fun actionJson(a: EventAction): JSONObject = JSONObject().put(K_ID, a.id).put(K_LABEL, a.label).put(K_STYLE, a.style).put(K_URL, a.url).apply {
            a.act?.let { put(K_PLUGIN, it.plugin).put(K_VIEW, it.view).put(K_ARGS, it.args).put(K_INPUT, it.input) }
        }

        private fun action(o: JSONObject): EventAction {
            val plugin = o.str(K_PLUGIN)
            val view = o.str(K_VIEW)
            val act = if (plugin != null && view != null) NoticeAct(plugin, view, o.str(K_ARGS), o.str(K_INPUT)) else null
            return EventAction(o.getString(K_ID), o.optString(K_LABEL), o.str(K_STYLE), o.str(K_URL), act)
        }

        private fun JSONObject.str(k: String): String? = if (isNull(k)) null else optString(k).ifEmpty { null }
    }
}
