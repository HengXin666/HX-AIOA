// HX-UI: 形状 / 连续曲率圆角 (squircle)。苹果的圆角从直边渐入, 没有圆弧接缝处的 "硬拐"。
package com.hengxin.aioa.kit

import androidx.compose.foundation.shape.CornerBasedShape
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/** iOS 观感的平滑度 (Figma "corner smoothing" 60%)。 */
const val APPLE_SMOOTHING = 0.6f
private const val ARC_STEPS = 6

/**
 * 连续曲率圆角: 每个角 = 三次曲线渐入 + 一小段圆弧 + 三次曲线渐出 (Figma squircle 算法)。
 * 继承 [CornerBasedShape], 所以能用在 clip, background, border 任何接受 Shape 的地方。
 */
@Immutable
class SquircleShape(radius: Dp, val smoothing: Float = APPLE_SMOOTHING) : CornerBasedShape(CornerSize(radius), CornerSize(radius), CornerSize(radius), CornerSize(radius)) {
    override fun copy(topStart: CornerSize, topEnd: CornerSize, bottomEnd: CornerSize, bottomStart: CornerSize) = this

    override fun createOutline(size: Size, topStart: Float, topEnd: Float, bottomEnd: Float, bottomStart: Float, layoutDirection: LayoutDirection): Outline =
        Outline.Generic(squirclePath(size, topEnd, smoothing))

    override fun equals(other: Any?) = other is SquircleShape && other.topStart == topStart && other.smoothing == smoothing
    override fun hashCode() = topStart.hashCode() * 31 + smoothing.hashCode()
}

/** 同心圆角: 内层圆角 = 外层圆角 - 两者间距, 嵌套的曲线才平行。 */
fun concentric(outer: Dp, inset: Dp, min: Dp = 4.dp): Dp = (outer - inset).coerceAtLeast(min)

private fun rad(deg: Float) = deg * PI.toFloat() / 180f

internal fun squirclePath(size: Size, radiusPx: Float, smoothingIn: Float): Path {
    val budget = min(size.width, size.height) / 2f
    val r = min(radiusPx, budget)
    val path = Path()
    if (r <= 0f) { path.addRect(androidx.compose.ui.geometry.Rect(Offset.Zero, size)); return path }
    var s = smoothingIn
    var p = (1 + s) * r
    s = min(s, budget / r - 1).coerceAtLeast(0f)
    p = min(p, budget)
    val arcMeasure = 90f * (1 - s)
    val arcLen = sin(rad(arcMeasure / 2)) * r * sqrt(2f)
    val alpha = (90f - arcMeasure) / 2
    val p3p4 = r * tan(rad(alpha / 2))
    val beta = 45f * s
    val c = p3p4 * cos(rad(beta))
    val d = c * tan(rad(beta))
    val b = (p - arcLen - c - d) / 3
    val a = 2 * b
    // 右上角的局部坐标 (角点为原点, 先沿 +x 再折向 +y), 四个角旋转复用
    val local = buildList {
        add(Offset(-p, 0f))
        add(Offset(-p + a, 0f)); add(Offset(-p + a + b, 0f)); add(Offset(-p + a + b + c, d))
    }
    val center = Offset(-r, r)
    val start = -90f + alpha
    val arc = (1..ARC_STEPS).map { i -> val t = rad(start + arcMeasure * i / ARC_STEPS); center + Offset(cos(t) * r, sin(t) * r) }
    val p2 = arc.last()
    val tail = listOf(p2 + Offset(d, c), p2 + Offset(d, b + c), Offset(0f, p))
    val w = size.width; val h = size.height
    val corners = listOf<(Offset) -> Offset>(
        { o -> Offset(w + o.x, o.y) },
        { o -> Offset(w - o.y, h + o.x) },
        { o -> Offset(-o.x, h - o.y) },
        { o -> Offset(o.y, -o.x) },
    )
    corners.forEachIndexed { i, tf ->
        val s0 = tf(local[0])
        if (i == 0) path.moveTo(s0.x, s0.y) else path.lineTo(s0.x, s0.y)
        val (c1, c2, e1) = Triple(tf(local[1]), tf(local[2]), tf(local[3]))
        path.cubicTo(c1.x, c1.y, c2.x, c2.y, e1.x, e1.y)
        arc.forEach { val q = tf(it); path.lineTo(q.x, q.y) }
        val (c3, c4, e2) = Triple(tf(tail[0]), tf(tail[1]), tf(tail[2]))
        path.cubicTo(c3.x, c3.y, c4.x, c4.y, e2.x, e2.y)
    }
    path.close()
    return path
}
