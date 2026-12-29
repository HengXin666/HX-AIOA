package com.hengxin.aioa.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import com.hengxin.aioa.ui.groupinfo.rememberStarted
import kotlinx.coroutines.delay

/** 定时重读的值: 页面至少 STARTED 且 on 时先读一次再每 periodMs 读一次, 退到后台就停, 回前台立刻补读; 每次都读最新一次组合传进来的 read */
@Composable
internal fun <T> rememberTicking(periodMs: Long, on: Boolean = true, read: () -> T): State<T> {
    val started = rememberStarted()
    val latest = rememberUpdatedState(read)
    val first = remember { latest.value() }
    return produceState(first, started, on, periodMs) { tickWhile(started && on, periodMs, { latest.value() }) { value = it } }
}

internal suspend fun <T> tickWhile(on: Boolean, periodMs: Long, read: () -> T, sleep: suspend (Long) -> Unit = { delay(it) }, emit: (T) -> Unit) {
    while (on) {
        emit(read())
        sleep(periodMs)
    }
}
