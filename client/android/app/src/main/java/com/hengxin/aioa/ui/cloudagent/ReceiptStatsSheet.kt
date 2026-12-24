package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ReceiptStats
import com.hengxin.aioa.proto.ReceiptStatsData
import com.hengxin.hxui.Sheet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// 回执监听 (#1222, 同 Web ReceiptStats.tsx): 打开, 回到前台 (visible 由 false 变 true), 点刷新各读一次 GET /receipts/stats (服务端切点 receipt.stats.read 现算); 不设定时器, 不轮询

private suspend fun loadReceiptStats(context: Context): Result<ReceiptStatsData> = withContext(Dispatchers.IO) {
    val r = Api.call(context, "GET", listOf(ReceiptStats.PATH))
    r.body?.let { Result.success(ReceiptStats.parse(it)) } ?: Result.failure(IllegalStateException(r.error ?: "请求失败"))
}

@Composable
internal fun ReceiptStatsSheet(visible: Boolean, onClose: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<ReceiptStatsData?>(null) }
    var fail by remember { mutableStateOf("") }
    fun load() {
        scope.launch { loadReceiptStats(context).onSuccess { data = it; fail = "" }.onFailure { fail = it.message.orEmpty() } }
    }
    LaunchedEffect(visible) { if (visible) load() }
    Sheet(onClose) { ReceiptStatsBody(ReceiptStatsUi(data, fail), ::load) }
}
