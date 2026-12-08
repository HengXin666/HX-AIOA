package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

/** 提示词里的一个变量 (#313): 名字, 说明, 预览用的示例值; required 删了功能就坏。 */
data class PromptVar(val name: String, val desc: String, val sample: String, val required: Boolean)

/** 分节文档的一节: 正文以 "## <key> 标题" 开头, 各节单独发出。 */
data class PromptSection(val key: String, val title: String, val reader: String, val vars: List<PromptVar>)

data class PromptDef(val id: String, val title: String, val group: String, val reader: String, val vars: List<PromptVar>, val sections: List<PromptSection>)

data class PromptOverride(val at: Long, val by: String)

/** 列表一项: 生效正文 = 覆盖或默认, 预览 = 生效正文代入示例值 (服务端算好)。 */
data class PromptItem(val def: PromptDef, val default: String, val override: PromptOverride?, val effective: String, val preview: String)

/** 已失效的覆盖: 注册表里没了这条, 或与现在的变量对不上。 */
data class PromptStale(val id: String, val reason: String, val at: Long)

/** 一组: 组名照服务端给的 def.group, 顺序按第一次出现。 */
data class PromptGroupItems(val name: String, val items: List<PromptItem>) {
    val changed: Int get() = items.count { it.override != null }
}

data class PromptList(val items: List<PromptItem>, val stale: List<PromptStale>) {
    val groups: List<PromptGroupItems>
        get() = items.groupBy { it.def.group }.map { (g, list) -> PromptGroupItems(g, list) }

    /** prompts 帧: 按 id 换掉那一条, 没见过的接在后面。 */
    fun put(item: PromptItem): PromptList =
        if (items.none { it.def.id == item.def.id }) copy(items = items + item)
        else copy(items = items.map { if (it.def.id == item.def.id) item else it })
}

/** GET prompts 与 prompts 帧的解码 (与 protocol/src/v1/prompts.ts 同形); 缺 id 的条目丢掉。 */
object PromptsDecode {
    fun list(o: JSONObject): PromptList? {
        val arr = o.optJSONArray("prompts") ?: return null
        return PromptList(objects(arr).mapNotNull(::item), objects(o.optJSONArray("stale")).mapNotNull(::stale))
    }

    fun item(o: JSONObject): PromptItem? {
        val d = o.optJSONObject("def") ?: return null
        val id = d.optString("id").ifEmpty { return null }
        val def = PromptDef(
            id, d.optString("title").ifEmpty { id }, d.optString("group"), d.optString("reader"),
            vars(d.optJSONArray("vars")),
            objects(d.optJSONArray("sections")).map { s -> PromptSection(s.optString("key"), s.optString("title"), s.optString("reader"), vars(s.optJSONArray("vars"))) },
        )
        val effective = o.optString("effective")
        return PromptItem(def, o.optString("default"), o.optJSONObject("override")?.let(::override), effective, o.optString("preview").ifEmpty { effective })
    }

    private fun stale(o: JSONObject): PromptStale? {
        val id = o.optString("id").ifEmpty { return null }
        return PromptStale(id, o.optString("reason"), o.optJSONObject("override")?.optLong("at") ?: 0L)
    }

    private fun override(o: JSONObject) = PromptOverride(o.optLong("at"), o.optString("by"))

    private fun vars(arr: JSONArray?): List<PromptVar> =
        objects(arr).mapNotNull { v -> v.optString("name").ifEmpty { null }?.let { PromptVar(it, v.optString("desc"), v.optString("sample"), v.optBoolean("required")) } }

    private fun objects(arr: JSONArray?): List<JSONObject> = if (arr == null) emptyList() else (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
}
