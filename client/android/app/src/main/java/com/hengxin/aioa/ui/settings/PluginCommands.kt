package com.hengxin.aioa.ui.settings

import android.content.Context
import android.net.Uri
import com.hengxin.aioa.Constants
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** 命令怎么执行 (三选一): 调本服务端接口, 外部浏览器打开, 往插件群发一句话。 */
sealed interface CommandRun {
    data class Call(val path: String) : CommandRun
    data class Open(val url: String) : CommandRun
    data class Send(val text: String) : CommandRun
}

/** commands 扩展点的一项; 没有 run 的是端上手写页面的命令 (如 GitHub 同步), 不在这里出现。 */
data class PluginCommand(val plugin: String, val id: String, val title: String, val icon: String?, val run: CommandRun)

private const val API_PREFIX = "api/"
private const val KEY_RUN = "run"
private const val HTTP = "http://"
private const val HTTPS = "https://"

/** run 的三种写法挑一种; 不认识或不安全的 (接口不在 api/ 下, 链接不是 http(s)) 返回 null。纯函数, 便于单测。 */
internal fun commandRun(api: String?, open: String?, send: String?): CommandRun? = when {
    api != null -> api.trim().trimStart('/').takeIf { it.startsWith(API_PREFIX) && ".." !in it }?.let { CommandRun.Call(it) }
    open != null -> open.trim().takeIf { it.startsWith(HTTPS) || it.startsWith(HTTP) }?.let { CommandRun.Open(it) }
    send != null -> send.trim().ifEmpty { null }?.let { CommandRun.Send(it) }
    else -> null
}

/** "api/v1/x?a=1&b=2" -> 路径 "api/v1/x" 与查询参数。纯函数, 便于单测。 */
internal fun splitApi(path: String): Pair<String, Map<String, String>> {
    val i = path.indexOf('?')
    if (i < 0) return path.trimEnd('/') to emptyMap()
    val query = path.substring(i + 1).split('&').filter { it.isNotEmpty() }.associate { kv ->
        val j = kv.indexOf('=')
        if (j < 0) dec(kv) to "" else dec(kv.substring(0, j)) to dec(kv.substring(j + 1))
    }
    return path.substring(0, i).trimEnd('/') to query
}

private fun dec(s: String): String = runCatching { java.net.URLDecoder.decode(s, "UTF-8") }.getOrDefault(s)

/** 插件的群: 装过就用安装记录里的, 否则按协议的规则算 (plugin- + 槽位)。 */
fun pluginChannel(id: String): String = Constants.PLUGIN_CHANNEL_PREFIX + (Constants.PLUGIN_SLOTS[id] ?: id)

/** commands 扩展点: 本账号所有生效插件的命令, 按插件详情页与搜索页展示。 */
object PluginCommands {
    val cache = ContribCache("commands", emptyList(), ::parse)

    fun of(plugin: String, all: List<PluginCommand>): List<PluginCommand> = all.filter { it.plugin == plugin }

    private fun parse(items: JSONArray): List<PluginCommand> = items.objects().mapNotNull { o ->
        val run = o.optJSONObject(KEY_RUN) ?: return@mapNotNull null
        val how = commandRun(run.optText("api"), run.optText("open"), run.optText("send")) ?: return@mapNotNull null
        val id = o.optText("id") ?: return@mapNotNull null
        PluginCommand(o.optString("plugin"), id, o.optText("title") ?: id, o.optText("icon"), how)
    }

    /**
     * 执行一条命令, 返回给人看的结果 (toast 用)。
     * send 往群发消息 (和聊天同一个通道), 返回是否交给了连接; channel 为插件群。
     */
    suspend fun run(context: Context, cmd: PluginCommand, channel: String, send: (String, String) -> Boolean): String = when (val r = cmd.run) {
        is CommandRun.Open -> {
            Browser.external(context, Uri.parse(r.url))
            "已在浏览器打开"
        }
        is CommandRun.Send -> if (send(channel, r.text)) "已发到插件群: ${r.text}" else "没连上服务端, 没发出去"
        is CommandRun.Call -> withContext(Dispatchers.IO) {
            val (path, query) = splitApi(r.path)
            val reply = Api.call(context, "POST", listOf(path), JSONObject(), query)
            val body = reply.body
            if (body == null) "${cmd.title} 失败: ${reply.error}"
            else body.optText("message") ?: body.optText("msg") ?: "${cmd.title} 已完成"
        }
    }
}
