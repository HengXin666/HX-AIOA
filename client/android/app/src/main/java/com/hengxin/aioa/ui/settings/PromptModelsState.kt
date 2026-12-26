package com.hengxin.aioa.ui.settings

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.SpecModelsDecode
import com.hengxin.aioa.proto.SpecModelsState
import com.hengxin.aioa.proto.SpecPreview
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * 提示词特化模型 (#1780, 同 Web core/prompt-models.ts): 打开提示词页时拉模型表, 之后跟 prompt-models 帧整份换; 改动后重拉提示词表 (选中一换, 生效正文都可能变)。
 * 预览按 (模型, 步) 取, 表一变 rev 加一, 页面据此重取。只有主账号拉得到。
 */
object PromptModelsState {
    var state by mutableStateOf<SpecModelsState?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var rev by mutableIntStateOf(0)
        private set

    suspend fun load(c: Context) {
        val r = withContext(Dispatchers.IO) { Api.call(c, "GET", listOf(Constants.PROMPT_MODELS_PATH)) }
        val v = r.body?.let(SpecModelsDecode::state)
        if (v != null) put(v, refetch = false)
        error = if (v == null) r.error ?: "服务端返回的格式不对" else null
    }

    fun onFrame(s: SpecModelsState) {
        if (state == null) return // 还没打开过提示词页, 打开时会拉
        put(s, refetch = true)
    }

    // refetch: 表变了 (不是第一次拉), 页面跟 changed 重拉提示词表与预览
    private fun put(s: SpecModelsState, refetch: Boolean) {
        state = s
        rev++
        if (refetch) changed++
    }

    /** 模型表改动的次数 (第一次拉不算); 提示词页 LaunchedEffect 跟它重拉提示词表。 */
    var changed by mutableIntStateOf(0)
        private set

    suspend fun preview(c: Context, id: String, step: String): Result<SpecPreview> {
        val r = withContext(Dispatchers.IO) { Api.call(c, "GET", listOf(Constants.PROMPT_MODELS_PATH, id, "preview"), query = if (step.isEmpty()) emptyMap() else mapOf("step" to step)) }
        return r.body?.let(SpecModelsDecode::preview)?.let { Result.success(it) } ?: Result.failure(Exception(r.error ?: "服务端返回的格式不对"))
    }

    private suspend fun send(c: Context, method: String, segs: List<String>, body: JSONObject? = null): Pair<JSONObject?, String?> {
        val r = withContext(Dispatchers.IO) { Api.call(c, method, segs, body) }
        r.body?.let(SpecModelsDecode::reply)?.let { put(it, refetch = true) }
        return r.body to r.error
    }

    /** App 里的动作: 走接口, 回包整份换模型表。 */
    fun actions(c: Context): SpecActions = object : SpecActions {
        override suspend fun activate(id: String) = send(c, "PUT", listOf(Constants.PROMPT_MODEL_ACTIVE_PATH), JSONObject().put("id", id)).second
        override suspend fun create(name: String, parent: String): Result<String> {
            val (body, err) = send(c, "POST", listOf(Constants.PROMPT_MODELS_PATH), JSONObject().put("name", name).put("extends", parent))
            val id = body?.optJSONObject("model")?.optString("id").orEmpty()
            return if (err == null && id.isNotEmpty()) Result.success(id) else Result.failure(Exception(err ?: "服务端返回的格式不对"))
        }
        override suspend fun putStep(model: String, step: String, text: String) = send(c, "PUT", listOf(Constants.PROMPT_MODELS_PATH, model, "steps", step), JSONObject().put("text", text)).second
        override suspend fun resetStep(model: String, step: String) = send(c, "DELETE", listOf(Constants.PROMPT_MODELS_PATH, model, "steps", step)).second
        override suspend fun remove(model: String) = send(c, "DELETE", listOf(Constants.PROMPT_MODELS_PATH, model)).second
        override fun toast(text: String) = kitToast(text)
    }
}
