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

/**
 * 走字的 tick 之外, 到 next 给的时刻再补当前时间 (#2403, 同 Web presence 到点重算): 在线状态的过期与等回调的截止 (到点本机翻超时) 当场重画,
 * 不等下一次走字; 补完再问 next 下一个时刻, 没有就停。新帧带来更早的时刻时 (next(tick) 变了) 重排。只是本地定时器, 不问服务端。
 */
@Composable
internal fun rememberNowAt(tick: Long, next: (Long) -> Long?): Long {
    val latest = rememberUpdatedState(next)
    val first = next(tick)
    val v = produceState(tick, tick, first) {
        value = tick
        var at = first
        while (at != null && at > value) {
            delay((at - System.currentTimeMillis()).coerceAtLeast(0L) + 1L)
            value = maxOf(System.currentTimeMillis(), at)
            at = latest.value(value)
        }
    }
    return maxOf(v.value, tick)
}
