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

/** 服务端下发的默认任务与任务段标记 (#313 P2): 进程里拉一次, 拉不到时记下原因, 下次打开接入向导再拉。 */
object ClientPromptsState {
    var value by mutableStateOf<ClientPrompts?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    suspend fun load(c: Context) {
        if (value != null) return
        val r = withContext(Dispatchers.IO) { Api.call(c, "GET", listOf(Constants.CLIENT_PROMPTS_PATH)) }
        val v = r.body?.let { ClientPromptsDecode.decode(it) }
        value = v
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
