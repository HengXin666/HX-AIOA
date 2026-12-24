// HX-UI: 无对应件。Agent 头像: 品牌或中性人形 (KitAvatar); 在跑时套一道贴身的行星光环。
package com.hengxin.aioa.kit

import com.hengxin.hxui.*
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
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.coroutines.launch

private const val ORBIT_MS = 2600
private const val TILT = -22f
private const val RX = .56f   // 环的横半径 / 头像直径: 只比头像宽出一点, 环大半压在脸上
private const val RY = .15f

/**
 * Agent 头像 (#394): 品牌头像, 认不出时中性人形 (KitAvatar), 圆形, 不画通用机器人脸。running: 套一道贴身的行星光环; 否则静止, 不带环。
 * 光环只比头像宽出约 6%, 后半圈藏在头像后面, 前半圈压在脸上, 靠遮挡出层次。
 */
@Composable
fun OrbitAvatar(who: Who, size: Dp, running: Boolean, onClick: (() -> Unit)? = null, ring: Boolean = true, onLongClick: (() -> Unit)? = null, face: Face = Face.Agent(brandOf(who.name, who.id))) {
    // 要长按 (群聊里 @它) 时换成同时认点按与长按的手势; 不要时仍用带回弹的 pressable
    val tap = if (onLongClick == null) Modifier.pressable { onClick?.invoke() }
    else Modifier.pointerInput(onClick, onLongClick) { detectTapGestures(onLongPress = { onLongClick() }) { onClick?.invoke() } }
    val motion = LocalChatMotion.current
    val theta by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(ORBIT_MS, easing = LinearEasing)))
    val lit by animateFloatAsState(if (running && ring) 1f else 0f, tween(280, easing = HxMotion.easeOut))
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
        Box(Modifier.size(size).clip(CircleShape).then(tap)) { KitAvatar(who.id, size, face) }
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

private const val KIT_ORBIT_MS = 2600
private const val KIT_ORBIT_ARC = 90f
private const val KIT_ORBIT_TOP = 225f

/**
 * 转动光环 (#1147, 同 Web kit KitOrbit): running 时内容外 4dp 一道 2dp 的圆环, 上 / 右 / 下三段取 info / chart4 / chart3, 左边空着, 2.6 秒转一圈;
 * 环画在内容外面不占位, 并排时由调用方留出间距; 减少动画时停在初始角度。
 */
@Composable
fun KitOrbit(running: Boolean, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val c = Aioa.colors
    val still = LocalReduceMotion.current
    val turn by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(KIT_ORBIT_MS, easing = LinearEasing)))
    val angle = if (still) 0f else turn
    val segs = listOf(c.info, c.chart4, c.chart3)
    Box(
        modifier.drawWithContent {
            drawContent()
            if (!running) return@drawWithContent
            val stroke = 2.dp.toPx()
            val inset = 4.dp.toPx() - stroke / 2
            val tl = Offset(-inset, -inset)
            val sz = Size(size.width + inset * 2, size.height + inset * 2)
            rotate(angle) { segs.forEachIndexed { i, col -> drawArc(col, KIT_ORBIT_TOP + KIT_ORBIT_ARC * i, KIT_ORBIT_ARC, false, tl, sz, style = Stroke(stroke)) } }
        },
        contentAlignment = Alignment.Center,
    ) { content() }
}
