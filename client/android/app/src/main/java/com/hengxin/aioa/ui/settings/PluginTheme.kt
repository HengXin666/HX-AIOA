package com.hengxin.aioa.ui.settings

import android.content.Context
import com.hengxin.aioa.config.JsonFile
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.ThemeDef
import com.hengxin.aioa.proto.ThemeModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * 主题插件 (扩展点 themes, 可多个插件各给一批, 同 Web PluginExtHost): 已启用的主题进主题目录, 外观里选哪套由 AppearancePrefs.theme 定,
 * 合成走切点 ui.theme.resolve (ThemeResolve)。服务端已把主题文件解析好 (ThemeServed), 端上不再拉主题文件;
 * 上次的目录存在本地, 启动时直接用, 不等网络; 连上后与收到 plugin_update 时重拉。
 */
object PluginTheme {
    private const val FILE = "plugin-themes.json"
    // 旧版只读 core.theme.base 时的缓存, 换成 themes 后删掉
    private const val LEGACY_FILE = "plugin-theme.json"
    private const val PATH = "${ApiPaths.PATH_PLUGIN_CONTRIB_ROOT}/themes"
    private const val KEY_ITEMS = "items"
    private val _flow = MutableStateFlow<Map<String, ThemeDef>>(emptyMap())
    val flow: StateFlow<Map<String, ThemeDef>> = _flow
    private var loaded = false

    private fun file(context: Context) = File(context.filesDir, FILE)

    /** 退出登录或换服务端时丢掉缓存, 免得沿用上一个账号的主题。 */
    fun clear(context: Context) {
        file(context).delete()
        _flow.value = emptyMap()
    }

    /** 读本地缓存 (只读一次)。 */
    fun load(context: Context) {
        if (loaded) return
        loaded = true
        File(context.filesDir, LEGACY_FILE).delete()
        _flow.value = ThemeModel.catalog(JsonFile.read(file(context))?.optJSONArray(KEY_ITEMS))
    }

    /** 向服务端要本账号已启用的主题; 没有主题插件就是空目录 (内置主题)。失败保持原样。 */
    suspend fun refresh(context: Context) = withContext(Dispatchers.IO) {
        val body = Api.call(context, "GET", listOf(PATH)).body ?: return@withContext
        val items = body.optJSONArray(KEY_ITEMS) ?: JSONArray()
        JsonFile.write(file(context), JSONObject().put(KEY_ITEMS, items))
        _flow.value = ThemeModel.catalog(items)
    }
}
