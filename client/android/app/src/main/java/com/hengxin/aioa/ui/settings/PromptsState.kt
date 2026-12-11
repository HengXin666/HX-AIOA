package com.hengxin.aioa.ui.settings

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.PromptItem
import com.hengxin.aioa.proto.PromptList
import com.hengxin.aioa.proto.PromptsDecode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** 提示词页 (#489) 的数据: 打开页面时拉全表, 之后按 prompts 帧逐条换; 只有主账号拉得到。 */
object PromptsState {
    var list by mutableStateOf<PromptList?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    suspend fun load(c: Context) {
        val r = withContext(Dispatchers.IO) { Api.call(c, "GET", listOf(Constants.PROMPTS_PATH)) }
        val v = r.body?.let { PromptsDecode.list(it) }
        if (v != null) list = v
        error = if (v == null) r.error ?: "服务端返回的格式不对" else null
    }

    // 还没拉过全表时不存单条, 打开页面会拉
    fun onFrame(item: PromptItem) {
        list = list?.put(item)
    }
}
