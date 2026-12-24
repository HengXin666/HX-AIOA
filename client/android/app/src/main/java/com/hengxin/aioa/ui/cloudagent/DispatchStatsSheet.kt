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
import com.hengxin.aioa.proto.DispatchStats
import com.hengxin.aioa.proto.RoomDispatchStats
import com.hengxin.aioa.ui.chat.ChatPresence
import com.hengxin.hxui.Sheet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// 按群调度统计 (#1159, 同 Web DispatchStats.tsx): 打开, 回到前台, 点刷新各读一次 GET /dispatch/stats (服务端切点 dispatch.stats.read 现算), 不设定时器;
// 开着时 "在跑" 跟着已有的群在线状态推送 (typing 的工作状态) 在本地变, 打开后没收到推送的群保持打开时的数

private suspend fun loadStats(context: Context): Result<RoomDispatchStats> = withContext(Dispatchers.IO) {
    val r = Api.call(context, "GET", listOf(DispatchStats.PATH))
    r.body?.let { Result.success(DispatchStats.parse(it)) } ?: Result.failure(IllegalStateException(r.error ?: "请求失败"))
}

@Composable
internal fun DispatchStatsSheet(presence: ChatPresence?, visible: Boolean, onClose: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<RoomDispatchStats?>(null) }
    var fail by remember { mutableStateOf("") }
    var openedAt by remember { mutableStateOf(System.currentTimeMillis()) }
    fun load() {
        scope.launch {
            loadStats(context).onSuccess { data = it; fail = ""; openedAt = System.currentTimeMillis() }.onFailure { fail = it.message.orEmpty() }
        }
    }
    LaunchedEffect(visible) { if (visible) load() }
    val now = System.currentTimeMillis()
    val busy = data?.rooms.orEmpty().mapNotNull { r -> presence?.typingSince(r.room, openedAt)?.let { r.room to DispatchStats.runningOf(it, now) } }.toMap()
    Sheet(onClose) { DispatchStatsBody(DispatchStatsUi(data, fail, busy), ::load) }
}
