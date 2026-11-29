package com.hengxin.aioa.ui.settings

import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * core.chat.renderer 的消息列表样式; 默认值就是没有插件时的样子。
 * compact: 紧凑间距与内边距; flat: 小圆角; avatar: 显示头像; absolute: 时间显示 月/日 时:分。
 */
data class ChatStyle(val compact: Boolean = false, val flat: Boolean = false, val avatar: Boolean = true, val absolute: Boolean = false) {
    companion object {
        val DEFAULT = ChatStyle()

        /** 从贡献字段算样式, 不认识的值按默认。纯函数, 便于单测。 */
        fun of(density: String?, bubble: String?, avatar: Boolean?, time: String?) = ChatStyle(
            compact = density == "compact",
            flat = bubble == "flat",
            avatar = avatar ?: true,
            absolute = time == "absolute",
        )
    }
}

/** 绝对时间: 月/日 时:分。 */
internal fun absoluteTime(ts: Long, locale: Locale = Locale.CHINA): String = SimpleDateFormat("MM/dd HH:mm", locale).format(Date(ts))

/** 消息渲染插件 (单选): 缓存与刷新同 [PluginTheme]。 */
object PluginChatStyle {
    val cache = ContribCache("core.chat.renderer", ChatStyle.DEFAULT, ::parse)
    val flow get() = cache.flow

    private fun parse(items: JSONArray): ChatStyle {
        val o = items.optJSONObject(0) ?: return ChatStyle.DEFAULT
        val avatar = if (o.has("avatar") && !o.isNull("avatar")) o.optBoolean("avatar", true) else null
        return ChatStyle.of(o.optText("density"), o.optText("bubble"), avatar, o.optText("time"))
    }
}
