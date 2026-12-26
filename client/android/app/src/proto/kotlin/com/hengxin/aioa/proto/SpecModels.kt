package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 提示词特化模型 (#1780, 同协议 protocol/src/v1/spec-model.ts 与 Web ui/me/PromptModels.tsx): 模型 = 对一组具名步骤每步选一份实现;
// 内置预设只读, 我的模型 (B 模型) 继承一个父模型且只存改了的步; 生效正文与预览都由服务端按模型链算好, 端里不另算

/** 一个模型: 内置预设或我的模型; steps 是它自己改了的步 (步骤键), 不含继承来的。 */
data class SpecModel(val id: String, val name: String, val parent: String?, val builtin: Boolean, val note: String, val steps: List<String>)

/** 一步: 整份提示词或分节提示词的一节, title 是页面上的名字。 */
data class SpecStep(val key: String, val title: String)

data class SpecStale(val model: String, val step: String, val reason: String)

data class SpecModelsState(val active: String, val presets: List<SpecModel>, val models: List<SpecModel>, val steps: List<SpecStep>, val stale: List<SpecStale>) {
    val all: List<SpecModel> get() = presets + models
    fun model(id: String): SpecModel? = all.firstOrNull { it.id == id }
    fun nameOf(id: String): String = model(id)?.name ?: id
    /** 要看的模型: 没了就看当前生效的。 */
    fun viewOf(id: String?): SpecModel = id?.let(::model) ?: model(active) ?: all.first()
}

/** 预览里的一种接法: 名字与拼好的接入语 (示例值代入)。 */
data class SpecRoute(val route: String, val title: String, val text: String)

/** 链上改了的一步: 改在哪个模型, 这一步的生效正文 (分节步只是那一节)。 */
data class SpecChanged(val step: String, val title: String, val from: String, val text: String)

data class SpecPreview(val model: String, val chain: List<String>, val routes: List<SpecRoute>, val changed: List<SpecChanged>, val step: Pair<String, String>?) {
    /** 继承链 "子 → 父 → 默认" 的写法。 */
    fun chainText(st: SpecModelsState): String = chain.joinToString(" → ") { st.nameOf(it) }
}

object SpecModelsDecode {
    const val DEFAULT = "default"
    const val ACTIVE = "生效中"

    fun state(o: JSONObject): SpecModelsState? {
        val presets = objects(o.optJSONArray("presets")).mapNotNull(::model)
        if (presets.isEmpty()) return null
        return SpecModelsState(
            o.optString("active").ifEmpty { DEFAULT }, presets, objects(o.optJSONArray("models")).mapNotNull(::model),
            objects(o.optJSONArray("steps")).mapNotNull { s -> s.optString("key").ifEmpty { null }?.let { SpecStep(it, s.optString("title").ifEmpty { it }) } },
            objects(o.optJSONArray("stale")).map { SpecStale(it.optString("model"), it.optString("step"), it.optString("reason")) },
        )
    }

    /** 改动接口的回包 { state, model? } 与 prompt-models 帧 { state } 都取 state。 */
    fun reply(o: JSONObject): SpecModelsState? = o.optJSONObject("state")?.let(::state)

    fun preview(o: JSONObject): SpecPreview? {
        val id = o.optString("model").ifEmpty { return null }
        return SpecPreview(
            id, strings(o.optJSONArray("chain")),
            objects(o.optJSONArray("routes")).map { SpecRoute(it.optString("route"), it.optString("title"), it.optString("text")) },
            objects(o.optJSONArray("changed")).map { SpecChanged(it.optString("step"), it.optString("title"), it.optString("from"), it.optString("text")) },
            o.optJSONObject("step")?.let { it.optString("key") to it.optString("text") },
        )
    }

    private fun model(o: JSONObject): SpecModel? {
        val id = o.optString("id").ifEmpty { return null }
        val steps = o.optJSONObject("steps")?.keys()?.asSequence()?.toList() ?: emptyList()
        return SpecModel(id, o.optString("name").ifEmpty { id }, o.optString("extends").takeIf { it.isNotEmpty() && !o.isNull("extends") }, o.optBoolean("builtin"), o.optString("note"), steps)
    }

    private fun strings(arr: JSONArray?): List<String> = if (arr == null) emptyList() else (0 until arr.length()).map { arr.optString(it) }

    private fun objects(arr: JSONArray?): List<JSONObject> = if (arr == null) emptyList() else (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
}
