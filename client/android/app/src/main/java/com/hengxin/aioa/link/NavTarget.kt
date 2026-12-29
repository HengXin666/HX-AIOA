package com.hengxin.aioa.link

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * 跳转目标 (消息 data.open, 与 Web / 服务端同一形状, 字段名不改):
 * {"to":"chat","channel","seq"?} | {"to":"plugin","plugin","path"?:[段]} | {"to":"agent-gui","host","session"} | {"to":"res","path":[段]} | {"to":"url","url"}。
 * 纯逻辑, 不依赖 Compose, :link 进程可用。
 */
sealed interface NavTarget {
    data class Chat(val channel: String, val seq: Long? = null) : NavTarget
    data class Plugin(val plugin: String, val path: List<String> = emptyList()) : NavTarget
    data class AgentGui(val host: String, val session: String) : NavTarget
    /** 资源页 (#/res/<段...>, 同协议 nav.ts 的 res): 如 hosts/<探针名> 主机详情, hosts/<探针名>/disk 打开并定位磁盘走势 (铃铛的主机离线 / 磁盘提醒) */
    data class Res(val path: List<String>) : NavTarget
    data class Url(val url: String) : NavTarget
}

object NavCodec {
    private const val K_TO = "to"
    private const val K_CHANNEL = "channel"
    private const val K_SEQ = "seq"
    private const val K_PLUGIN = "plugin"
    private const val K_PATH = "path"
    private const val K_HOST = "host"
    private const val K_SESSION = "session"
    private const val K_URL = "url"
    private const val TO_CHAT = "chat"
    private const val TO_PLUGIN = "plugin"
    private const val TO_AGENT_GUI = "agent-gui"
    private const val TO_URL = "url"
    private const val TO_RES = "res"
    // 与协议 NAV_MAX_SEGS 同值: res 路径最多几段
    private const val MAX_SEGS = 8
    private const val PLUGINS = "plugins"
    private const val AGENT = "agent"
    private const val GUI = "gui"
    private const val UTF8 = "UTF-8"
    private val WEB = Regex("^https?://", RegexOption.IGNORE_CASE)

    private fun JSONObject.s(k: String) = optString(k).trim().ifEmpty { null }

    fun parse(o: JSONObject?): NavTarget? {
        o ?: return null
        return when (o.optString(K_TO)) {
            TO_CHAT -> o.s(K_CHANNEL)?.let { NavTarget.Chat(it, if (o.has(K_SEQ)) o.optLong(K_SEQ).takeIf { s -> s > 0 } else null) }
            TO_PLUGIN -> o.s(K_PLUGIN)?.let { p ->
                val a = o.optJSONArray(K_PATH)
                NavTarget.Plugin(p, if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }.filter { it.isNotEmpty() })
            }
            TO_AGENT_GUI -> {
                val h = o.s(K_HOST)
                val s = o.s(K_SESSION)
                if (h != null && s != null) NavTarget.AgentGui(h, s) else null
            }
            TO_RES -> o.optJSONArray(K_PATH)?.let { a -> (0 until a.length()).map { a.optString(it) } }?.let(::res)
            TO_URL -> o.s(K_URL)?.takeIf { WEB.containsMatchIn(it) }?.let { NavTarget.Url(it) }
            else -> null
        }
    }

    /** res 路径: 1 到 MAX_SEGS 段, 每段非空 (同协议 parseNavTarget) */
    private fun res(path: List<String>): NavTarget.Res? = path.takeIf { p -> p.size in 1..MAX_SEGS && p.all { it.isNotBlank() } }?.let { NavTarget.Res(it) }

    /** JSON 文本 -> 目标; 不是 JSON 或认不出返回 null。 */
    fun parse(json: String?): NavTarget? = json?.trim()?.takeIf { it.startsWith("{") }?.let { runCatching { JSONObject(it) }.getOrNull() }?.let(::parse)

    private fun dec(s: String) = runCatching { URLDecoder.decode(s.replace("+", "%2B"), UTF8) }.getOrDefault(s)
    private fun enc(s: String) = URLEncoder.encode(s, UTF8).replace("+", "%20")

    /**
     * 反解 Web 地址 (与 Web router.parseLoc 一致): /#/c/<群>[/<seq>], /#/chat/<群>, /#/plugins/<插件>/<段...>, /#/res/<段...>, /#/agent/gui/<主机>/<会话>;
     * 网页地址 (http/https) 成 url 目标; 其它返回 null。段做 URI 解码。
     */
    fun parseHref(href: String?): NavTarget? {
        val h = href?.trim().orEmpty()
        if (h.isEmpty()) return null
        if (WEB.containsMatchIn(h)) return NavTarget.Url(h)
        if (!h.startsWith("/#") && !h.startsWith("#")) return null
        val segs = h.removePrefix("/").removePrefix("#").split('/').filter { it.isNotEmpty() }.map(::dec)
        val rest = segs.drop(1)
        return when (segs.firstOrNull()) {
            "c", TO_CHAT -> rest.firstOrNull()?.let { NavTarget.Chat(it, rest.getOrNull(1)?.toLongOrNull()?.takeIf { s -> s > 0 }) }
            PLUGINS -> rest.firstOrNull()?.let { NavTarget.Plugin(it, rest.drop(1)) }
            TO_RES -> res(rest)
            AGENT -> if (rest.size >= 3 && rest[0] == GUI) NavTarget.AgentGui(rest[1], rest[2]) else null
            else -> null
        }
    }

    /** 先认 data.open, 没有再反解 data.url。 */
    fun of(open: String?, url: String?): NavTarget? = parse(open) ?: parseHref(url)

    /** 聊天气泡上的 "打开": 有 data.open 就用它, 否则只认站内 data.url (网页链接正文里已能点)。 */
    fun inApp(open: String?, url: String?): NavTarget? = parse(open) ?: parseHref(url)?.takeIf { it !is NavTarget.Url }

    fun toJson(t: NavTarget): String = when (t) {
        is NavTarget.Chat -> JSONObject().put(K_TO, TO_CHAT).put(K_CHANNEL, t.channel).apply { t.seq?.let { put(K_SEQ, it) } }
        is NavTarget.Plugin -> JSONObject().put(K_TO, TO_PLUGIN).put(K_PLUGIN, t.plugin).apply { if (t.path.isNotEmpty()) put(K_PATH, JSONArray(t.path)) }
        is NavTarget.AgentGui -> JSONObject().put(K_TO, TO_AGENT_GUI).put(K_HOST, t.host).put(K_SESSION, t.session)
        is NavTarget.Res -> JSONObject().put(K_TO, TO_RES).put(K_PATH, JSONArray(t.path))
        is NavTarget.Url -> JSONObject().put(K_TO, TO_URL).put(K_URL, t.url)
    }.toString()

    /** 目标 -> Web 地址 (旧客户端与 Web 用的 data.url 同一写法)。 */
    fun toHref(t: NavTarget): String = when (t) {
        is NavTarget.Chat -> "/#/c/" + enc(t.channel) + (t.seq?.let { "/$it" } ?: "")
        is NavTarget.Plugin -> "/#/" + (listOf(PLUGINS, t.plugin) + t.path).joinToString("/") { enc(it) }
        is NavTarget.AgentGui -> "/#/" + listOf(AGENT, GUI, t.host, t.session).joinToString("/") { enc(it) }
        is NavTarget.Res -> "/#/" + (listOf(TO_RES) + t.path).joinToString("/") { enc(it) }
        is NavTarget.Url -> t.url
    }
}
