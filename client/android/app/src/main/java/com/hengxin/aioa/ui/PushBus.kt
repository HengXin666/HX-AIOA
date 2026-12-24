package com.hengxin.aioa.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import com.hengxin.aioa.proto.ServerFrame
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch

private const val BUFFER = 64

/**
 * 推送代替轮询 (#1169, 同 Web core/push-sync.ts): ChatModel 把界面进程长连接收到的帧都发到这里, 界面按帧对上了再取;
 * 长连接断了又连上时 reconnects 加一, 订阅方补取一次 (断线期间的帧收不到, 消息以服务端为准)。帧在主线程到达。
 */
object PushBus {
    private val flow = MutableSharedFlow<ServerFrame>(extraBufferCapacity = BUFFER)
    val frames: SharedFlow<ServerFrame> = flow
    var reconnects by mutableIntStateOf(0)
        private set
    private var was = false

    fun emit(frame: ServerFrame) {
        flow.tryEmit(frame)
    }

    fun status(online: Boolean) {
        if (online && !was) reconnects++
        was = online
    }

    /** 订阅后长连接 (重新) 连上时调 load; 订阅那一刻的状态不算。 */
    suspend fun onReconnect(load: suspend () -> Unit) {
        snapshotFlow { reconnects }.drop(1).collect { load() }
    }

    /** 帧对上 match 就调 load, 长连接重连后也调一次 (同 Web onPush); 挂起到所在协程取消。 */
    suspend fun on(match: (ServerFrame) -> Boolean, load: suspend () -> Unit) {
        coroutineScope {
            launch { onReconnect(load) }
            frames.collect { if (match(it)) load() }
        }
    }
}
