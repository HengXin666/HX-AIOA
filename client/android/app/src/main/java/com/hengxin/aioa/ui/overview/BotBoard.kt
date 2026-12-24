package com.hengxin.aioa.ui.overview

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Dot
import com.hengxin.hxui.Panel
import com.hengxin.hxui.SectionTitle
import com.hengxin.hxui.Text
import kotlinx.coroutines.delay
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Bot 工作面板 (#1115 P6, 同 Web ui/overview/BotBoard.tsx): 一 Agent 一行, 状态点, 第 n/m 步 · 步骤名, 要看的处数, 今日累计, 北京时间 24 小时时间条。
// 数据直连 VPS 上的 hxoad (DirectSource), 打开和挂着都不请求 Hub; 时钟与时长每秒本地走; 离线写 "VPS 离线 · 显示 hh:mm 的快照" 并置灰。

private const val TICK_MS = 1_000L
private const val DAY = 86_400_000f
private val BAR_H = 6.dp
private const val DIM = 0.6f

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
    if (s.rows.isEmpty() && (s.state == DirectState.NOHOST || s.state == DirectState.NOKEY)) return
    val c = Aioa.colors
    val live = s.state == DirectState.LIVE
    val now = if (live) tick else s.at.takeIf { it > 0 } ?: tick
    val doing = s.rows.count { it.state == "working" }
    val day0 = bjDayStart(now)
    Column(modifier) {
        SectionTitle("Bot 工作面板", s.rows.size)
        Panel {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (live) Text(if (doing > 0) "≥$doing 进行中" else "都歇着", c.textSecondary, 12)
                else Text(
                    (if (s.at > 0) "VPS 离线 · 显示 ${SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(s.at))} 的快照" else if (s.state == DirectState.CONNECTING) "正在连 VPS…" else "VPS 离线 · 还没有快照") +
                        if (s.error.isNotEmpty()) " · ${s.error}" else "",
                    c.textSecondary, 12,
                )
                s.rows.forEach { r -> BotLine(r, now, day0, if (live) 1f else DIM) }
            }
        }
    }
}

@Composable
private fun BotLine(r: BotRow, now: Long, day0: Long, alpha: Float) {
    val c = Aioa.colors
    val dot = when (r.state) { "working" -> c.success; "idle" -> c.warning; else -> c.textSecondary }
    val stateText = when (r.state) { "working" -> "在干活"; "idle" -> "歇着"; else -> "安静" }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Dot(dot.copy(alpha = alpha))
            Spacer(Modifier.width(6.dp))
            Text(r.label + if (r.agent.isNotEmpty() && r.agent != "main") " · ${r.agent}" else "", c.text.copy(alpha = alpha), 13, Modifier.weight(1f), FontWeight.Medium)
            if (r.attention > 0) Text("${r.attention} 处要看  ", c.danger.copy(alpha = alpha), 11)
            Text("今日 ${dur(todayMs(r, now))}", c.textSecondary, 11)
        }
        val sub = (if (r.step.isNotEmpty()) "第 ${r.step} 步" + (if (r.stepTitle.isNotEmpty()) " · ${r.stepTitle}" else "") else stateText) +
            (if (r.space.isNotEmpty()) " · ${r.space}" else "") + (if (r.sessions > 1) " · ${r.sessions} 个会话" else "")
        Text(sub, c.textSecondary, 11, maxLines = 1)
        val track = c.surfaceAlt
        val on = c.success.copy(alpha = alpha)
        val mark = c.textSecondary
        Canvas(Modifier.fillMaxWidth().height(BAR_H)) {
            val w = size.width
            val x = { t: Long -> ((t - day0) / DAY).coerceIn(0f, 1f) * w }
            drawRoundRect(track, cornerRadius = CornerRadius(size.height / 2))
            r.segs.forEachIndexed { i, (a, b0) ->
                val b = if (i == r.segs.lastIndex && r.running) now else b0
                drawRoundRect(on, Offset(x(a), 0f), Size(maxOf(2f, x(b) - x(a)), size.height), CornerRadius(size.height / 2))
            }
            drawRect(mark, Offset(x(now), 0f), Size(1.5f, size.height))
        }
    }
}
