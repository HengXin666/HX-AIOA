// HX-UI: 材质 (琉璃 Liuli, #255 §4) 的常量。材质本身由引擎按身后的背景计算 (LiuliEngine.kt, LiuliSurface.kt); 这里只放没有取色时的默认色, 圆角与状态底。
package com.hengxin.aioa.kit

import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// CSS blur(σ) 的参数是标准差; Skia 的模糊半径 r 换成 σ = 0.57735 r + 0.5, 反过来算出同样糊的半径
private const val SKIA_SIGMA_SCALE = 0.57735f
private const val SKIA_SIGMA_BIAS = 0.5f

/** CSS `blur(px)` 在 Haze / Skia 里对应的模糊半径。 */
fun cssBlur(px: Float): Dp = ((px - SKIA_SIGMA_BIAS) / SKIA_SIGMA_SCALE).dp

/** 琉璃的默认色值 (没有壁纸取色时): liuli.css 深色 --ll-acrylic 30,37,48 / -high 63,74,92, dsh liuli-css.ts 362 --liuli-control-rgb 51,61,78; 无壁纸时的底 (仓库深色底 #0B0B0B, 源码是 #000)。 */
object Liuli {
    val base = Color(0xFF0B0B0B)
    val tint = Color(0xFF1E2530)
    val tintHigh = Color(0xFF3F4A5C)
    val control = Color(0xFF333D4E)
    // 默认源色 #1D9BF0 的 M3 深色 outlineVariant / outline
    val line = Color(0xFF41474D)
    val outline = Color(0xFF8B9198)
    val primary = Color(0xFF5ED3C3)
    val tertiary = Color(0xFFF2B866)
    // 圆角: liuli.css --ll-radius 14 / --ll-radius-sm 10 / --ll-radius-xs 7; 会话行 12 (layout.css .recent-contact-item); 菜单项 8 (layout.css .q-context-menu-item)
    val radius = 14.dp
    val radiusSm = 10.dp
    val radiusXs = 7.dp
    val radiusRow = 12.dp
    val radiusItem = 8.dp
    // 状态底: 行按下 = 玻璃字色 7% (liuli.css 215-216 --ll-tint-rgb 0.07), 菜单项 brand 14% (layout.css 1029)
    const val HOVER_ALPHA = 0.07f
    const val MENU_HOVER_ALPHA = 0.14f
    // 选中行 brand 16% (liuli.css 220-221)
    const val ACTIVE_ALPHA = 0.16f
    // MetaRow 的按下块 (存量页面)
    const val PRESS_ALPHA = 0.55f
}

/** 系统 "减少动画" (安卓开发者选项动画缩放为 0): 动效直接落到终态 (motion.css prefers-reduced-motion)。App 根上提供。 */
val LocalReduceMotion = staticCompositionLocalOf { false }
