package com.hengxin.aioa.ui.settings

import android.content.Context
import androidx.core.content.pm.PackageInfoCompat
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.JsonFile
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** 插件扩展点贡献接口要带的端与构建号 (#156): 服务端按它过滤本端渲染不了的贡献。 */
object PluginClient {
    @Volatile
    private var build: Long? = null

    fun build(context: Context): Long = build ?: runCatching {
        PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName, 0))
    }.getOrDefault(0L).also { build = it }

    fun query(context: Context): Map<String, String> =
        mapOf(Constants.QUERY_CLIENT to Constants.CLIENT_ANDROID, Constants.QUERY_CLIENT_BUILD to build(context).toString())
}

/**
 * 一个扩展点的生效贡献 (GET plugin-contrib/{point}) 的本地缓存, 照 [PluginTheme] 的做法:
 * 启动时先用上次的结果, 连上后与收到 plugin_update 时重拉; 失败保持原样, 退出登录清掉。
 */
class ContribCache<T>(private val point: String, private val empty: T, private val parse: (JSONArray) -> T) {
    private val _flow = MutableStateFlow(empty)
    val flow: StateFlow<T> = _flow
    private var loaded = false

    private fun file(context: Context) = File(context.filesDir, "plugin-contrib-$point.json")

    fun clear(context: Context) {
        file(context).delete()
        _flow.value = empty
    }

    fun load(context: Context) {
        if (loaded) return
        loaded = true
        JsonFile.read(file(context))?.optJSONArray(KEY_ITEMS)?.let { _flow.value = runCatching { parse(it) }.getOrDefault(empty) }
    }

    suspend fun refresh(context: Context) = withContext(Dispatchers.IO) {
        val body = Api.call(context, GET, listOf(Constants.PLUGIN_CONTRIB_PATH, point), query = PluginClient.query(context)).body ?: return@withContext
        val items = body.optJSONArray(KEY_ITEMS) ?: JSONArray()
        JsonFile.write(file(context), JSONObject().put(KEY_ITEMS, items))
        _flow.value = runCatching { parse(items) }.getOrDefault(empty)
    }

    private companion object {
        const val KEY_ITEMS = "items"
        const val GET = "GET"
    }
}

/** 插件扩展点的统一入口: 主题, 命令, 消息渲染, 插槽挂载清单一起加载, 刷新, 清掉 (widgets 由服务端落成插件工作台, 走 spaces)。 */
object PluginContrib {
    fun load(context: Context) {
        PluginTheme.load(context)
        PluginCommands.cache.load(context)
        PluginChatStyle.cache.load(context)
        com.hengxin.aioa.ui.pview.PluginMounts.cache.load(context)
    }

    suspend fun refresh(context: Context) {
        PluginTheme.refresh(context)
        PluginCommands.cache.refresh(context)
        PluginShortcuts.publish(context, PluginCommands.cache.flow.value)
        PluginChatStyle.cache.refresh(context)
        com.hengxin.aioa.ui.pview.PluginMounts.cache.refresh(context)
    }

    /** 退出登录或换服务端时丢掉缓存, 免得沿用上一个账号的贡献。 */
    fun clear(context: Context) {
        PluginTheme.clear(context)
        com.hengxin.aioa.ui.pview.PluginSlots.clear()
        com.hengxin.aioa.ui.pview.PluginViews.clearDisk(context)
        PluginCommands.cache.clear(context)
        PluginShortcuts.publish(context, emptyList())
        PluginChatStyle.cache.clear(context)
        com.hengxin.aioa.ui.pview.PluginMounts.cache.clear(context)
    }
}

internal fun JSONObject.optText(key: String): String? = if (isNull(key)) null else optString(key).ifEmpty { null }

internal fun JSONArray.objects(): List<JSONObject> = (0 until length()).mapNotNull { optJSONObject(it) }
