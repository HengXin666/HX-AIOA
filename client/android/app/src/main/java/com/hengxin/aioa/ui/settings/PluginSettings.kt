package com.hengxin.aioa.ui.settings

import android.content.Context
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** 设置项的类型, 与协议 FIELD_TYPES 一致。 */
enum class SettingType(val key: String) {
    STRING("string"), NUMBER("number"), BOOLEAN("boolean"), OBJECT("object"), ARRAY("array");

    companion object {
        fun of(key: String?): SettingType = entries.firstOrNull { it.key == key } ?: STRING
    }
}

/** 一个插件设置项: value 是当前生效值 (没改过就是默认), 原样保留 JSON 类型。 */
data class PluginSetting(val id: String, val title: String, val type: SettingType, val default: Any?, val value: Any?)

private const val INDENT = 2
private const val KEY_VALUES = "values"

/** 设置值 -> 输入框里的文字: 对象与数组排版成多行 JSON。 */
internal fun settingText(type: SettingType, v: Any?): String = when {
    v == null || v == JSONObject.NULL -> ""
    type == SettingType.OBJECT && v is JSONObject -> v.toString(INDENT)
    type == SettingType.ARRAY && v is JSONArray -> v.toString(INDENT)
    type == SettingType.NUMBER && v is Number -> numberText(v)
    else -> v.toString()
}

/** 整数不带 .0。纯函数, 便于单测。 */
internal fun numberText(n: Number): String {
    val d = n.toDouble()
    return if (d == Math.floor(d) && !d.isInfinite() && kotlin.math.abs(d) < 1e15) d.toLong().toString() else d.toString()
}

/** 数字输入 -> 值; 不是数字返回 null。纯函数, 便于单测。 */
internal fun parseNumber(text: String): Number? {
    val t = text.trim()
    return t.toLongOrNull() ?: t.toDoubleOrNull()?.takeIf { it.isFinite() }
}

/** 输入框文字 -> 要保存的值; 清空 = 回到默认 (null, 与 Web 一致); 格式不对返回失败, 带上给人看的原因。 */
internal fun settingValue(type: SettingType, text: String): Result<Any?> = runCatching {
    if (type != SettingType.BOOLEAN && text.isBlank()) return@runCatching null
    when (type) {
        SettingType.STRING -> text
        SettingType.BOOLEAN -> text.toBooleanStrict()
        SettingType.NUMBER -> parseNumber(text) ?: error("不是数字")
        SettingType.OBJECT -> JSONTokener(text.trim()).nextValue() as? JSONObject ?: error("不是 JSON 对象")
        SettingType.ARRAY -> JSONTokener(text.trim()).nextValue() as? JSONArray ?: error("不是 JSON 数组")
    }
}.recoverCatching { if (it is IllegalStateException) throw it else error("JSON 格式不对") }

/** 插件设置接口: 读本账号的生效值, 改的项 PUT 上去 (值为 null 回默认)。 */
class PluginSettingsApi(private val context: Context) {
    /** 没有设置 (404) 或接口失败时返回空列表, 页面就不显示 "设置" 区。 */
    suspend fun get(plugin: String): List<PluginSetting> = withContext(Dispatchers.IO) {
        parse(Api.call(context, "GET", listOf(Constants.PLUGIN_SETTINGS_PATH, plugin)).body)
    }

    suspend fun put(plugin: String, values: Map<String, Any?>): Result<List<PluginSetting>> = withContext(Dispatchers.IO) {
        val body = JSONObject().put(KEY_VALUES, JSONObject().apply { values.forEach { (k, v) -> put(k, v ?: JSONObject.NULL) } })
        val r = Api.call(context, "PUT", listOf(Constants.PLUGIN_SETTINGS_PATH, plugin), body)
        r.body?.let { Result.success(parse(it)) } ?: Result.failure(IllegalStateException(r.error ?: "保存失败"))
    }

    private fun parse(body: JSONObject?): List<PluginSetting> = body?.optJSONArray("items")?.objects().orEmpty().mapNotNull { o ->
        val id = o.optText("id") ?: return@mapNotNull null
        PluginSetting(id, o.optText("title") ?: id, SettingType.of(o.optText("type")), o.opt("default").takeIf { it != JSONObject.NULL }, o.opt("value").takeIf { it != JSONObject.NULL })
    }
}
