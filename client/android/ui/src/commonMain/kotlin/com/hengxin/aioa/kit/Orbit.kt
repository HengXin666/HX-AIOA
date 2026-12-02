// HX-UI: 无对应件。Agent 头像: 默认是胶囊眼的脸 (干活时四处看, 会眨眼), 自定义头像用视差跟着视线轻移; 在跑时套一道贴身的行星光环。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.Dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.coroutines.launch

private const val ORBIT_MS = 2600
private const val TILT = -22f
private const val RX = .56f   // 环的横半径 / 头像直径: 只比头像宽出一点, 环大半压在脸上
private const val RY = .15f

/** 四处看的视线落点 (x, y 各在 -1..1), 每个停一会儿再快速跳到下一个, 像在扫屏幕上的东西。 */
private val LOOKS = listOf(Offset(-1f, -.2f), Offset(-.9f, .4f), Offset(.2f, -.8f), Offset(1f, -.1f), Offset(.8f, .5f), Offset(0f, 0f))
private const val SACCADE_MS = 110
private const val HOLD_MS = 520L
private const val BLINK_EVERY_MS = 2900L

/**
 * 视线与眨眼。active: 四处看 + 每 2.9s 眨一次; 否则回正, 慢眨。
 * 帧时钟计时 (frameDelay), 截图逐帧推进时也对。
 */
@Composable
private fun rememberEyes(active: Boolean): Pair<Animatable<Offset, *>, Animatable<Float, *>> {
    val gaze = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    val lid = remember { Animatable(1f) }
    val still = LocalChatMotion.current == ChatMotion.Off
    LaunchedEffect(active, still) {
        if (!active || still) { gaze.animateTo(Offset.Zero, tween(200)); return@LaunchedEffect }
        launch {
            while (true) {
                frameDelay(BLINK_EVERY_MS)
                lid.animateTo(.1f, tween(70)); lid.animateTo(1f, tween(110))
            }
        }
        var i = 0
        while (true) {
            gaze.animateTo(LOOKS[i % LOOKS.size], tween(SACCADE_MS, easing = AioaMotion.easeOut))
            frameDelay(HOLD_MS + (i % 3) * 140L)
            i++
        }
    }
    return gaze to lid
}

/** 胶囊眼的脸: Agent 色的圆底, 两只竖胶囊眼; gaze 让两只眼一起移, lid 是眼睛竖向的开合。 */
@Composable
private fun AgentFace(tint: Color, size: Dp, gaze: Offset, lid: Float) {
    Canvas(Modifier.size(size)) {
        val d = this.size.minDimension
        drawCircle(Brush.verticalGradient(listOf(tint, Color(tint.red * .72f, tint.green * .72f, tint.blue * .72f))))
        val w = d * .12f
        val h = d * .30f * lid.coerceAtLeast(.12f)
        val gx = gaze.x * d * .10f
        val gy = gaze.y * d * .08f
        listOf(-1f, 1f).forEach { s ->
            val cx = center.x + s * d * .14f + gx
            val cy = center.y - d * .02f + gy
            drawRoundRect(Color(0xFF101014), Offset(cx - w / 2, cy - h / 2), Size(w, h), CornerRadius(w / 2))
        }
    }
}

/**
 * Agent 头像。默认 (who.icon 为空) 画胶囊眼的脸; 有自定义头像时, 头像内容跟着视线做 3dp 内的视差平移,
 * 并有一点高光反向移动, 读起来是 "在看别处"。running: 四处看 + 套行星光环; 否则静止, 不带环。
 * 光环只比头像宽出约 6%, 后半圈藏在头像后面, 前半圈压在脸上并在脸上投一道影, 靠遮挡出层次。
 */
@Composable
fun OrbitAvatar(who: Who, size: Dp, running: Boolean, onClick: (() -> Unit)? = null, ring: Boolean = true, onLongClick: (() -> Unit)? = null) {
    // 要长按 (群聊里 @它) 时换成同时认点按与长按的手势; 不要时仍用带回弹的 pressable
    val tap = if (onLongClick == null) Modifier.pressable { onClick?.invoke() }
    else Modifier.pointerInput(onClick, onLongClick) { detectTapGestures(onLongPress = { onLongClick() }) { onClick?.invoke() } }
    val motion = LocalChatMotion.current
    val (gaze, lid) = rememberEyes(running)
    val theta by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(ORBIT_MS, easing = LinearEasing)))
    val lit by animateFloatAsState(if (running && ring) 1f else 0f, tween(280))
    val angle = if (motion != ChatMotion.Off) theta else 60f
    val tint = who.tint
    Box(
        Modifier.size(size).drawWithContent {
            if (lit > 0f) ring(tint, lit, back = true, angle = angle)
            drawContent()
            if (lit > 0f) ring(tint, lit, back = false, angle = angle)
        },
        contentAlignment = Alignment.Center,
    ) {
        if (who.icon == null) {
            Box(Modifier.size(size).clip(CircleShape).then(tap)) { AgentFace(tint, size, gaze.value, lid.value) }
        } else {
            Box(Modifier.size(size).clip(CircleShape).background(tint.copy(alpha = .22f)).then(tap), contentAlignment = Alignment.Center) {
                Box(Modifier.graphicsLayer { translationX = gaze.value.x * size.toPx() * .07f; translationY = gaze.value.y * size.toPx() * .06f }) { Icon(who.icon, tint, size * .52f) }
                // 反向移动的高光: 视线往左, 光斑往右, 像头微微转过去
                Canvas(Modifier.fillMaxSize()) {
                    val g = gaze.value
                    drawCircle(Brush.radialGradient(listOf(Color.White.copy(alpha = .16f), Color.Transparent), Offset(center.x - g.x * this.size.width * .25f, this.size.height * .22f), this.size.width * .45f))
                }
            }
        }
    }
}

private fun DrawScope.ring(tint: Color, lit: Float, back: Boolean, angle: Float) {
    val d = size.minDimension
    val rx = d * RX
    val ry = d * RY
    val c = center
    rotate(TILT, c) {
        val tl = Offset(c.x - rx, c.y - ry)
        val sz = Size(rx * 2, ry * 2)
        if (back) {
            drawArc(tint.copy(alpha = .35f * lit), 180f, 180f, false, tl, sz, style = Stroke(d * .035f, cap = StrokeCap.Round))
        } else {
            // 先在脸上投影, 再画环: 环两端渐隐, 正前方最亮
            drawArc(Color.Black.copy(alpha = .35f * lit), 0f, 180f, false, tl + Offset(0f, d * .035f), sz, style = Stroke(d * .06f, cap = StrokeCap.Round))
            val fade = Brush.horizontalGradient(0f to tint.copy(alpha = .15f * lit), .5f to tint.copy(alpha = lit), 1f to tint.copy(alpha = .15f * lit), startX = tl.x, endX = tl.x + sz.width)
            drawArc(tint.copy(alpha = .18f * lit), 0f, 180f, false, tl, sz, style = Stroke(d * .10f, cap = StrokeCap.Round))
            drawArc(fade, 0f, 180f, false, tl, sz, style = Stroke(d * .04f, cap = StrokeCap.Round))
        }
        val rad = angle * PI.toFloat() / 180f
        if ((sin(rad) < 0f) != back) return@rotate
        val p = Offset(c.x + rx * cos(rad), c.y + ry * sin(rad))
        val dim = if (back) .4f else 1f
        drawCircle(tint.copy(alpha = .35f * dim * lit), d * .07f, p)
        drawCircle(Color.White.copy(alpha = dim * lit), d * .03f, p)
    }
}
