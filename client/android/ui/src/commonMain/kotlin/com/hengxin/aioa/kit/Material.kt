// HX-UI: 材质 / 表面档位 (质感)。docs/design/ui-spec/material.md 第 3~4 节: 石墨灰阶, 七层表面, 发光, 虹彩焦点环。只有深色。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CornerBasedShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.CacheDrawScope
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.innerShadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import androidx.compose.ui.graphics.shadow.Shadow as BlurShadow

/** 石墨灰阶 (3.1): 中性, 微冷 1 级。 */
object Graphite {
    // 页面底纯黑, 卡是深灰 (#230 视觉基线, 主人拍板): 层次靠 "卡比底亮" 一档, 不靠描边与阴影
    val g0 = Color(0xFF000000) // canvas 页面底
    val g1 = Color(0xFF0E0E10) // well 下沉区, 卡里的井, 比卡暗
    val g2 = Color(0xFF1C1C1E) // slab 卡 / 砖
    val g3 = Color(0xFF2C2C2E) // raised 次按钮 / 选择片
    val g4 = Color(0xFF3A3A3C) // raised-hi 选中 / 悬停
    val g5 = Color(0xFF48484A) // knob 旋钮, 不放字
    // 令牌要不透明: 调用方常对 border / textSecondary 再 copy(alpha), 半透明白会越调越亮
    val line = Color(0xFF2A2A2D)    // 分隔线, 约等于卡 (g2) 上的白 7%
    val ink = Color(0xFFF5F5F7)     // 主文字
    val inkSoft = Color(0xFF8E8E93) // 次文字 (灰元信息), g0~g3 上都 >= 4.6:1
}

/** 强调色与语义色 (3.1, 待定 1 取橙红)。页面只从这里取色。 */
object MatColor {
    val accent = Color(0xFFF43A10)
    val accentDeep = Color(0xFF4A1609)   // 激活底 (T3s), 画廊对 R5 #301562 的亮度比调过
    val accentText = Color(0xFFFF7350)   // g3 以上作字
    val onAccent = Color(0xFF0D0D0D)     // 实心强调件上的字
    // 语义色降一档饱和: 纯黑底上荧光绿太刺眼 (#230 视觉基线)
    val success = Color(0xFF3DD68C)
    val successText = Color(0xFF45BE99)
    val warning = Color(0xFFEFB513)
    val danger = Color(0xFFFF5C8A)
    val info = Color(0xFF4BA3F7)
    val light = Color.White              // 亮边 / 镜面 / 字的基色
    val shade = Color.Black              // 内阴影 / 投影
    val focusWarm = Color(0xFFFFF1D9)    // 焦点环外的暖白光
}

/** 白色透明度分级的字 (3.1): 主 100 / 次 60 / 三级 50; 30 / 18 只给非文字。 */
object MatInk {
    val primary = MatColor.light
    val secondary = MatColor.light.copy(alpha = 0.6f)
    val tertiary = MatColor.light.copy(alpha = 0.5f)
    val off = MatColor.light.copy(alpha = 0.3f)
    val faint = MatColor.light.copy(alpha = 0.18f)
    val unlit = MatColor.light.copy(alpha = 0.22f) // 未达刻度 / 熄灭段 (3.6)
    val line = MatColor.light.copy(alpha = 0.08f)
}

/** 渐变亮边: 顶 / 侧 / 底的透明度, 方向固定与竖直成 10° (4.1)。tint 给侧与底, topTint 给顶 (T3: 白顶 + 强调色侧底)。 */
@Immutable data class Rim(val top: Float, val side: Float, val bottom: Float, val tint: Color = MatColor.light, val topTint: Color = tint)

/** 发光: 颜色取件自身, 这里只给强度与几何。 */
@Immutable data class Glow(val alpha: Float, val radius: Dp, val dy: Dp, val spread: Dp)

/** 一档表面 = 七层 (噪点不做, 待定 3)。null 表示这层不画。名字避开 material3 的 Surface。 */
@Immutable data class SurfaceTier(
    val fill: Color, val fillLift: Float,
    val specular: Float,
    val specularDp: Dp = 0.dp, val specularFrac: Float = 0f,
    val specularHard: Boolean = false,                // T3: 硬边镜面 (R7), 两个色标贴在 specularDp 处
    val rim: Rim?, val inner: BlurShadow?, val drop: BlurShadow?, val glow: Glow?,
    val fillAlpha: Float = 1f,                        // T4 洗色
)

// 卡的亮边只留一丝顶光: 纯黑底上卡本身已经抬起来, 边一亮就显得像描边框
private val rimSlab = Rim(.10f, .05f, .03f)

object AioaSurface {
    val page = SurfaceTier(Graphite.g0, 0f, 0f, rim = null, inner = null, drop = null, glow = null)
    val slab = SurfaceTier(Graphite.g2, .01f, .03f, specularDp = 10.dp, rim = rimSlab, inner = null, drop = null, glow = null)
    val well = SurfaceTier(Graphite.g1, 0f, 0f, rim = Rim(0f, 0f, .06f), inner = BlurShadow(6.dp, MatColor.shade.copy(.55f), offset = DpOffset(0.dp, 2.dp)), drop = null, glow = null)
    val raised = SurfaceTier(Graphite.g3, .02f, .06f, specularFrac = .4f, rim = Rim(.28f, .14f, .08f), inner = null, drop = null, glow = null)
    val raisedHi = raised.copy(fill = Graphite.g4, rim = Rim(.34f, .18f, .10f))
    val pressed = SurfaceTier(Graphite.g2, 0f, 0f, rim = Rim(.10f, .03f, .04f), inner = BlurShadow(4.dp, MatColor.shade.copy(.45f), offset = DpOffset(0.dp, 1.dp)), drop = null, glow = null)
    val litGlow = Glow(.35f, 20.dp, 4.dp, (-2).dp)
    val softGlow = Glow(.28f, 16.dp, 2.dp, 0.dp)
    val lit = SurfaceTier(MatColor.accent, .10f, .45f, specularDp = 2.dp, specularHard = true, rim = Rim(.55f, .50f, .30f, tint = MatColor.accent, topTint = MatColor.light), inner = null, drop = null, glow = litGlow)
    val litSoft = SurfaceTier(MatColor.accentDeep, .04f, .08f, specularFrac = .5f, rim = Rim(.70f, .30f, .25f, tint = MatColor.accent), inner = null, drop = null, glow = softGlow)
    val overlayDrop = BlurShadow(32.dp, MatColor.shade.copy(.6f), offset = DpOffset(0.dp, 12.dp)) // 只给 T4
    // 玻璃件 (visual-principles §8): 白 7% 底 + 白 10% 细边, 图标块与圆钮用它, 放在卡上和纯黑底上都成立
    val glass = SurfaceTier(MatColor.light, 0f, 0f, rim = Rim(.14f, .10f, .07f), inner = null, drop = null, glow = null, fillAlpha = .07f)
    val ghostRim = SurfaceTier(Color.Transparent, 0f, .04f, specularFrac = .4f, rim = Rim(.30f, .14f, .10f), inner = null, drop = null, glow = null, fillAlpha = 0f)
    val overlay = SurfaceTier(Graphite.g2, 0f, .05f, specularFrac = .5f, rim = rimSlab, inner = null, drop = overlayDrop, glow = null, fillAlpha = .70f)
}

/** 焦点环几何 (Spec 待加): 宽 2dp, 外移 2dp; 外光暖白 6%, 半径 12dp。 */
object FocusRing {
    val width = 2.dp
    val outset = 2.dp
    const val GLOW_ALPHA = .06f
    const val BLOOM_ALPHA = .22f // 环自身的彩色晕 (R6 环外有同色散光), 画廊调出
    const val BLOOM_WIDTH = 3f   // 晕的线宽 = 环宽的倍数
    val glowRadius = 12.dp
}

/** 虹彩焦点环 (R6 实测): sweepGradient 顺时针比例 (0 = 右, 屏幕 y 向下), 约 1/3 圈是暗的。 */
val IRIDESCENT = listOf(
    0.00f to Color(0xFF2A2A2D), 0.17f to Color(0xFF2A2A2D), 0.22f to Color(0xFF295280),
    0.28f to Color(0xFFE1DAC0), 0.33f to Color(0xFFFFF1D9), 0.44f to Color(0xFF57B198),
    0.53f to Color(0xFF8C75AB), 0.61f to Color(0xFF9DB1F0), 0.67f to Color(0xFFEDFFFF),
    0.72f to Color(0xFFFFF378), 0.78f to Color(0xFFB33411), 0.84f to Color(0xFF2A2A2D),
    1.00f to Color(0xFF2A2A2D),
)

private const val TAN10_HALF = 0.088f // tan 10° / 2: 亮边起止点的水平偏移占高的比例
private const val GLOW_LAYERS = 12
private const val GLOW_SQUASH = 0.7f // 实现 B: 光在竖直方向压扁 (4.1)
private const val TAG_CORE_HI = .18f
private const val TAG_CORE_LO = .12f
private val TAG_HALO = 6.dp

/**
 * 表面入口: 按 4.1 的顺序叠 发光 -> 外投影 -> 底 -> 内阴影 -> 镜面 + 渐变边。
 * 发光与投影画到件外, 所以要放在 clip 之前, 父布局也不能裁。glowColor 缺省用件的底色。
 */
fun Modifier.aioaSurface(tier: SurfaceTier, shape: Shape, glowColor: Color? = null): Modifier {
    var m = this
    tier.glow?.let { g -> m = m.glowBehind(shape, glowColor ?: tier.fill, g) }
    tier.drop?.let { m = m.dropShadow(shape, it) }
    m = m.drawWithCache {
        val outline = shape.createOutline(size, layoutDirection, this)
        val top = lerp(tier.fill, MatColor.light, tier.fillLift).copy(alpha = tier.fillAlpha)
        val fill = Brush.verticalGradient(listOf(top, tier.fill.copy(alpha = tier.fillAlpha)))
        onDrawBehind { drawOutline(outline, fill) }
    }
    tier.inner?.let { m = m.innerShadow(shape, it) }
    return m.drawWithCache {
        val outline = shape.createOutline(size, layoutDirection, this)
        val path = Path().apply { addOutline(outline) }
        val specH = if (tier.specularDp > 0.dp) tier.specularDp.toPx() else size.height * tier.specularFrac
        val spec = specularBrush(tier, specH)
        val rim = tier.rim?.let { rimDraw(it, shape) }
        onDrawBehind {
            if (spec != null) clipPath(path) { drawRect(spec, size = Size(size.width, specH + 1f)) }
            rim?.invoke(this)
        }
    }
}

private fun specularBrush(tier: SurfaceTier, h: Float): Brush? {
    if (tier.specular <= 0f || h <= 0f) return null
    val c = MatColor.light.copy(alpha = tier.specular)
    if (!tier.specularHard) return Brush.verticalGradient(listOf(c, c.copy(alpha = 0f)), endY = h)
    // 硬边: 前 h 像素满强度, 之后 1px 内骤降到三分之一再淡出 (R7 第 4px 骤降)
    return Brush.verticalGradient(0f to c, h / (h + 1f) to c, 1f to c.copy(alpha = tier.specular / 3f), endY = h + 1f)
}

/** 渐变边: 1 物理像素, 先内缩 0.5px 免得半像素糊; 起止点按高的 tan10° 偏, 不随宽变。 */
private fun CacheDrawScope.rimDraw(rim: Rim, shape: Shape): DrawScope.() -> Unit {
    val inset = Size(size.width - 1f, size.height - 1f)
    val outline = shape.createOutline(inset, layoutDirection, this)
    val dx = TAN10_HALF * size.height
    val brush = Brush.linearGradient(
        0f to rim.topTint.copy(alpha = rim.top), .5f to rim.tint.copy(alpha = rim.side), 1f to rim.tint.copy(alpha = rim.bottom),
        start = Offset(size.width / 2 - dx, 0f), end = Offset(size.width / 2 + dx, size.height),
    )
    return { translate(.5f, .5f) { drawOutline(outline, brush, style = Stroke(1f)) } }
}

/** 形状外扩后的轮廓 (横 ex, 竖 ey 像素): 圆角也加外扩量, 光的外缘才是圆的。 */
private fun CacheDrawScope.expanded(shape: Shape, ex: Float, ey: Float = ex): Outline {
    val s = Size(size.width + 2 * ex, size.height + 2 * ey)
    val r = (shape as? CornerBasedShape)?.topStart?.toPx(size, this)?.coerceAtMost(size.minDimension / 2)
    val grown = if (r != null) RoundedCornerShape(r + (ex + ey) / 2) else shape
    return grown.createOutline(s, layoutDirection, this)
}

/** 一圈光: 层轮廓 + 偏移 + 透明度。各层权重取 (1 - t)^2 的差分, 叠起来核心 = alpha, 到 reach 处平滑归零。 */
private class Halo(val outline: Outline, val dx: Float, val dy: Float, val alpha: Float)

private fun CacheDrawScope.halo(shape: Shape, from: Float, reach: Float, alpha: Float, squash: Float = 1f, dy: Float = 0f): List<Halo> =
    (0 until GLOW_LAYERS).map { i ->
        val t0 = i.toFloat() / GLOW_LAYERS; val t1 = (i + 1f) / GLOW_LAYERS
        val ex = from + reach * t1; val ey = from * squash + reach * t1 * squash
        Halo(expanded(shape, ex, ey), -ex, -ey + dy, alpha * ((1 - t0) * (1 - t0) - (1 - t1) * (1 - t1)))
    }

private fun DrawScope.drawHalo(layers: List<Halo>, color: Color) {
    for (h in layers) translate(h.dx, h.dy) { drawOutline(h.outline, color.copy(alpha = h.alpha)) }
}

/**
 * 发光 (实现 B): 不模糊, 不占离屏位图。GLOW_LAYERS 层外扩轮廓叠成从核心到 0 的衰减,
 * 竖直方向的外扩压扁到 GLOW_SQUASH 并下移 dy (R5: 四周都有, 下方略长)。
 */
fun Modifier.glowBehind(shape: Shape, color: Color, glow: Glow): Modifier = drawWithCache {
    val layers = halo(shape, glow.spread.toPx(), glow.radius.toPx(), glow.alpha, GLOW_SQUASH, glow.dy.toPx())
    onDrawBehind { drawHalo(layers, color) }
}

/** 虹彩焦点环 (F, 3.2 / 4.1): 件外 2dp 的暗槽 + 2dp 虹彩扫描环 + 暖白外光。 */
fun Modifier.focusRing(shape: Shape, on: Boolean = true): Modifier = if (!on) this else drawWithCache {
    val w = FocusRing.width.toPx(); val out = FocusRing.outset.toPx()
    val groove = expanded(shape, out / 2)
    val ring = expanded(shape, out + w / 2)
    val warm = halo(shape, out + w, FocusRing.glowRadius.toPx(), FocusRing.GLOW_ALPHA)
    val sweep = Brush.sweepGradient(*IRIDESCENT.toTypedArray(), center = Offset(size.width / 2, size.height / 2))
    onDrawBehind {
        drawHalo(warm, MatColor.focusWarm)
        translate(-out / 2, -out / 2) { drawOutline(groove, Graphite.g0, style = Stroke(out)) }
        val e = out + w / 2
        translate(-e, -e) {
            drawOutline(ring, sweep, alpha = FocusRing.BLOOM_ALPHA, style = Stroke(w * FocusRing.BLOOM_WIDTH))
            drawOutline(ring, sweep, style = Stroke(w))
        }
    }
}

/**
 * 状态标签 (3.4 / 4.1): SoftTag 形 (圆角 6, 不可点)。glow 只给需要注意的状态 (运行中 / 待审批 / 出错):
 * 底是语义色径向 18% -> 12%, 外面 6dp 同色 12% -> 0 的光团; 不带光时同 SoftTag。
 */
@Composable
fun StatusTag(text: String, tone: Color, glow: Boolean = true) {
    val shape = RoundedCornerShape(AioaShape.tag)
    val m = Modifier.drawWithCache {
        val rings = halo(shape, 0f, TAG_HALO.toPx(), TAG_CORE_LO)
        val core = shape.createOutline(size, layoutDirection, this)
        val coreBrush = Brush.radialGradient(listOf(tone.copy(alpha = TAG_CORE_HI), tone.copy(alpha = TAG_CORE_LO)), radius = size.maxDimension / 2)
        onDrawBehind {
            if (glow) drawHalo(rings, tone)
            if (glow) drawOutline(core, coreBrush) else drawOutline(core, tone.copy(alpha = TAG_CORE_LO))
        }
    }
    Text(text, tone, AppleType.CAPTION1, m.padding(horizontal = 6.dp, vertical = 2.dp), weight = FontWeight.SemiBold)
}

/**
 * T4 浮层玻璃: 外投影 -> Haze 模糊 (有背景源时) -> g2 @ 70% 洗色 + 镜面 + 渐变边。
 * 没有背景源时退回 T1 + T4 的投影 (3.4)。
 */
@Composable
fun Modifier.aioaOverlay(shape: Shape, backdrop: HazeState?, radius: Dp): Modifier {
    val base = dropShadow(shape, AioaSurface.overlayDrop)
    val blurred = if (backdrop != null) base.glass(backdrop, radius, GlassWeight.Thick) else base
    val tier = if (backdrop != null) AioaSurface.overlay.copy(drop = null) else AioaSurface.slab
    return blurred.aioaSurface(tier, shape)
}
