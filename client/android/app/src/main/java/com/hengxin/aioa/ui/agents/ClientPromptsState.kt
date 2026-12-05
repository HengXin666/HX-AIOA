package com.hengxin.aioa.ui.agents

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ClientPrompts
import com.hengxin.aioa.proto.ClientPromptsDecode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** 服务端下发的默认任务与任务段标记 (#313 P2), 拉不到时记下原因。 */
object ClientPromptsState {
    var value by mutableStateOf<ClientPrompts?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    // 每次打开向导都重拉, 主人在提示词页改了下次打开就生效; 拉不到时先用上次那份
    suspend fun load(c: Context) {
        val r = withContext(Dispatchers.IO) { Api.call(c, "GET", listOf(Constants.CLIENT_PROMPTS_PATH)) }
        val v = r.body?.let { ClientPromptsDecode.decode(it) }
        if (v != null) value = v
        error = if (v == null) r.error ?: "服务端返回的格式不对" else null
    }
}

/** 用到时拉; 返回已拉到的那份, 还没有时为 null。 */
@Composable
fun rememberClientPrompts(): ClientPrompts? {
    val c = LocalContext.current
    LaunchedEffect(Unit) { ClientPromptsState.load(c) }
    return ClientPromptsState.value
}
