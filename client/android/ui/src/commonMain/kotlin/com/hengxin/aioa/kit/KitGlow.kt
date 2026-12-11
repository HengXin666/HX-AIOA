// HX-UI: 无对应件 (效果层)。流光着色 (#577, docs/design/ui-spec/patterns/glow.md), 与 Web kit/glow.tsx 同名同义。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.toRect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import kotlinx.coroutines.delay

/** Always 常驻循环; Hover 指针停在上面或手指按住时循环; Once 每当 play 变大扫一次 (0 不扫) */
enum class KitGlowTrigger { Always, Hover, Once }

/**
 * Blend (默认): 光层混合到下面已画好的东西上, 深色内容染色, 底色不变, 要放在不透明的底上 (卡片, 胶囊, 复制框);
 * Ink (文字高光): 光只落在内容自己的笔画上 (字与图标), 不看底色, 放在任何底上 (如气泡里的 "思考中")。
 */
enum class KitGlowLook { Blend, Ink }

// 时长同 presence.md 的 R.sheen: 扫 1600, 停 600; 光带宽占内容宽的 0.6, 与 Web .aioa-glow-band 同
private const val SWEEP_MS = 1600
private const val GAP_MS = 600L
// 缓动同 Web .aioa-glow 的 cubic-bezier(0.42, 0, 0.58, 1) (CSS ease-in-out), 两端同一条曲线
private val SWEEP_EASE = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)
private const val BAND = .6f
// 光带竖向是内容高的 1.5 倍的椭圆 (Web 的 inset -25% + 50% 圆角), 椭圆半径 0.6 以外渐隐 (Web 的 blur)
private const val TALL = 1.5f
private val FEATHER = arrayOf(0f to Color.Black, .6f to Color.Black, 1f to Color.Transparent)
private const val IDLE = -1f

/**
 * 流光着色: 一道柔和的渐变光扫过内容。Blend: 浅色主题 Lighten 让深色的字与图标染色, 深色主题 Darken 让浅色的染色, 底色不变;
 * Ink: 内容先画进自己的图层, 光按 SrcAtop 只染内容的笔画。
 * 光的颜色取令牌 (info, chart4, chart3), 主题插件改这三个令牌就换光的颜色; 混合模式只写在这里 (tools/check-glow.ts 守)。
 * 系统 "移除动画" (LocalReduceMotion) 时不出光。
 */
@Composable
fun Modifier.kitGlow(trigger: KitGlowTrigger = KitGlowTrigger.Hover, play: Int = 0, look: KitGlowLook = KitGlowLook.Blend): Modifier {
    if (LocalReduceMotion.current) return this
    val c = Aioa.colors
    val mode = if (Aioa.tokens.dark) BlendMode.Darken else BlendMode.Lighten
    val stops = listOf(Color.Transparent, c.info, c.chart4, c.chart3, Color.Transparent)
    val k = remember { Animatable(IDLE) }
    val layer = remember { Paint() }
    val plain = remember { Paint() }
    var hovering by remember { mutableStateOf(false) }
    val sweep = suspend { k.snapTo(0f); k.animateTo(1f, tween(SWEEP_MS, easing = SWEEP_EASE)); k.snapTo(IDLE) }
    val looping = trigger == KitGlowTrigger.Always || (trigger == KitGlowTrigger.Hover && hovering)
    LaunchedEffect(looping) {
        if (!looping) { if (trigger != KitGlowTrigger.Once) k.snapTo(IDLE); return@LaunchedEffect }
        while (true) { sweep(); delay(GAP_MS) }
    }
    LaunchedEffect(play) { if (trigger == KitGlowTrigger.Once && play > 0) sweep() }
    val hover = if (trigger != KitGlowTrigger.Hover) Modifier else Modifier.pointerInput(Unit) {
        awaitPointerEventScope {
            while (true) {
                when (awaitPointerEvent(PointerEventPass.Initial).type) {
                    PointerEventType.Enter, PointerEventType.Press -> hovering = true
                    PointerEventType.Exit, PointerEventType.Release -> hovering = false
                }
            }
        }
    }
    return then(hover).drawWithContent {
        val p = k.value
        if (p == IDLE) return@drawWithContent drawContent()
        val ink = look == KitGlowLook.Ink
        if (ink) drawContext.canvas.saveLayer(size.toRect(), plain)
        drawContent()
        val w = size.width * BAND
        val x = -w + (size.width + w) * p
        // 与 Web 同形: 图层里先画横向渐变, 再用椭圆渐隐 (DstIn) 羽化上下与四角, 整层按 mode (Ink 是 SrcAtop) 合到内容上
        layer.blendMode = if (ink) BlendMode.SrcAtop else mode
        drawContext.canvas.saveLayer(size.toRect(), layer)
        drawRect(Brush.horizontalGradient(stops, startX = x, endX = x + w))
        val mid = Offset(x + w / 2, size.height / 2)
        scale(1f, size.height * TALL / w, pivot = mid) {
            drawRect(Brush.radialGradient(*FEATHER, center = mid, radius = w / 2), Offset(x, mid.y - w / 2), Size(w, w), blendMode = BlendMode.DstIn)
        }
        drawContext.canvas.restore()
        if (ink) drawContext.canvas.restore()
    }
}

/** 流光着色的包裹写法, 与 Web `<KitGlow>` 同名; 只给某个现成件加光时用 Modifier.kitGlow */
@Composable
fun KitGlow(
    modifier: Modifier = Modifier,
    trigger: KitGlowTrigger = KitGlowTrigger.Hover,
    play: Int = 0,
    look: KitGlowLook = KitGlowLook.Blend,
    content: @Composable () -> Unit,
) {
    Box(modifier.kitGlow(trigger, play, look)) { content() }
}
