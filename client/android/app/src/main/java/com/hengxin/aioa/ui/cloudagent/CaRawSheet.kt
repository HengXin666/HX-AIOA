package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import com.hengxin.aioa.proto.CaRawLog
import com.hengxin.aioa.proto.CaRawLogs
import com.hengxin.hxui.Sheet
import kotlinx.coroutines.launch

// 原始记录 (#2120 三, 同 Web RawLog.tsx): 打开读最新一页, 加载更早按上游游标往前翻; 只走服务端 (Hub), 不轮询
@Composable
internal fun CaRawSheet(api: CloudAgentApi, t: CaChat, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var log by remember(t) { mutableStateOf<CaRawLog?>(null) }
    var fail by remember(t) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var raw by remember { mutableStateOf(true) }
    fun load(before: String? = null) {
        busy = true
        scope.launch {
            runCatching { api.rawPage(t, before) }
                .onSuccess { o -> log = CaRawLogs.page(o, if (before != null) log else null); fail = "" }
                .onFailure { fail = it.message.orEmpty() }
            busy = false
        }
    }
    LaunchedEffect(t) { load() }
    Sheet(onClose) { CaRawBody(CaRawUi(log, fail, busy), raw, { raw = it }, { log?.next?.let { load(it) } }, { load() }) }
}
