package com.hengxin.aioa.ui.overview

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hengxin.aioa.kit.BotBoardView
import com.hengxin.aioa.kit.DirectState
import kotlinx.coroutines.delay

// Bot 工作面板 (#1115 P6, 同 Web ui/overview/BotBoard.tsx): 画法在组件库 kit/BotBoardKit.kt (桌面画廊用同一份截图对照),
// 这里只接数据源: 前台连, 退后台断; 时钟每秒本地走, 不请求。

private const val TICK_MS = 1_000L

private object Board {
    @Volatile var src: DirectSource? = null
    fun of(ctx: android.content.Context): DirectSource = src ?: synchronized(this) { src ?: DirectSource(ctx.applicationContext).also { src = it } }
}

@Composable
fun BotBoard(modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val src = remember { Board.of(ctx) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_START) src.start() else if (e == Lifecycle.Event.ON_STOP) src.stop()
        }
        owner.lifecycle.addObserver(obs)
        if (owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) src.start()
        onDispose { owner.lifecycle.removeObserver(obs); src.stop() }
    }
    val s by src.status.collectAsState()
    var tick by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(TICK_MS); tick = System.currentTimeMillis() } }
    BotBoardView(s, if (s.state == DirectState.LIVE) tick else s.at.takeIf { it > 0 } ?: tick, modifier)
}
