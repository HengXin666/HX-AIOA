// HX-UI: 无对应件。琉璃引擎的 Compose 一层 (#267): 根上登记壁纸取样场, 每个控件量出自己在屏上的位置, 取身后的颜色, 按配方算出叠色与字色。
// 玻璃件自己取样时真模糊 (API 31+ 的 Haze, liuli.css backdrop-filter), 31 以下用算出来的不透明合成色; 嵌在玻璃里的件只铺叠色 (dsh settings-menu-material.ts 95-98)。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur

// index.js 1037-1044: 0 2 10 rgba(0,0,0, 0.6 x 0.4) 与 0 8 28 rgba(0,0,0, 0.6 x 0.47) (DEFAULT_SETTINGS.shadow = 0.6, 暗色 k = 1)
private val CARD_SHADOW = Shadow(10.dp, Color.Black.copy(alpha = 0.24f), offset = DpOffset(0.dp, 2.dp))
private val FLOAT_SHADOW = Shadow(28.dp, Color.Black.copy(alpha = 0.28f), offset = DpOffset(0.dp, 8.dp))
// liuli.css 43 / dsh liuli-css.ts 36: 噪声 feFuncA slope 0.045
private const val NOISE = 0.045f

/** 控件身后是什么: 给根坐标里的矩形与模糊扩散半径, 回答平均色。glass 为真时身后是一层玻璃 (子件不再自己取样)。 */
@Stable
class LiuliBehind(val glass: Boolean, private val at: (Rect, Float) -> Color) {
    fun color(rect: Rect, spread: Float): Color = at(rect, spread)
}

/** 引擎开着 (有壁纸) 时不为 null; kit 的控件看它决定走琉璃材质。 */
val LocalLiuliBehind = compositionLocalOf<LiuliBehind?> { null }

/**
 * 根: 壁纸取样场 + 根的尺寸 + 已登记的承载层。WallpaperHost 与 DialogBackdrop 里提供。
 * wall 只看壁纸 (承载层自己用); behind 再把盖在那里的承载层按覆盖比例合成进去, 浮在承载层上的件 (岛, 弹层) 用它。
 */
@Stable
class LiuliRoot(val field: LiuliField) {
    var size by mutableStateOf(Size.Zero)
    internal val panes = mutableStateListOf<LiuliSkin>()
    val wall = LiuliBehind(false) { r, spread -> field.average(r, size, spread) }
    val behind = LiuliBehind(false) { r, spread ->
        var c = wall.color(r, spread)
        val area = r.width * r.height
        if (area > 0f) panes.forEach { p ->
            val o = p.rect.intersect(r)
            if (o.width > 0f && o.height > 0f) c = mixOver(p.behind.color(r, spread), c, o.width * o.height / area)
        }
        c
    }
}

val LocalLiuliRoot = compositionLocalOf<LiuliRoot?> { null }

/** 承载层 (liuli.css 第 1 节: 唯一挂玻璃的大容器, 如会话列表): 只取壁纸, 并登记到根上, 让浮在它上面的件知道身后有它。 */
@Composable
fun LiuliPane(shape: Shape, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val root = LocalLiuliRoot.current
    if (root == null) { Box(modifier, content = content); return }
    val inks = liuliInks()
    val px = LocalDensity.current.density
    val skin = remember(root, inks, px) { LiuliSkin(LiuliRecipes.pane, root.wall, inks, px) }
    DisposableEffect(root, skin) { root.panes.add(skin); onDispose { root.panes.remove(skin) } }
    LiuliContent(skin) { Box(modifier.liuli(skin, shape), content = content) }
}

/** 引擎用的派生色, 取自当前令牌 (有壁纸取色时由 tokensOf 填进来)。 */
@Composable
fun liuliInks(): LiuliInks {
    val c = Aioa.colors
    return LiuliInks(c.acrylic, c.acrylicHigh, c.control, c.accent, c.onAccent, c.primaryContainer, c.onPrimaryContainer, c.text, c.textSecondary, c.textTertiary, c.line, c.outline)
}

/** 一个控件的琉璃状态: 它在根上的位置 (onGloballyPositioned 写入) 与由此算出的样子。 */
@Stable
class LiuliSkin internal constructor(given: LiuliRecipe, private val parent: LiuliBehind, private val inks: LiuliInks, private val px: Float) {
    val recipe = if (parent.glass) given.nested() else given
    var rect by mutableStateOf(Rect.Zero)
    /** 这件自己做 backdrop-filter: 有模糊且直接压在壁纸上 (嵌在玻璃里的不再取样, 见 [nested])。 */
    val sampled = recipe.blurPx > 0f
    private val spread = if (sampled) recipe.blurPx * px else 0f
    val look by derivedStateOf { liuliLook(recipe, inks, parent.color(rect, spread), sampled) }

    /** 给子件的 "身后": 子件所在处, 这层玻璃盖在它的身后之上的合成色。 */
    val behind = LiuliBehind(parent.glass || recipe.tint != LiuliTint.Clear) { r, _ ->
        val under = parent.color(r, spread).let { if (sampled) saturate(it, recipe.saturation) else it }
        if (recipe.tint == LiuliTint.Clear) under else mixOver(look.fill.copy(alpha = 1f), under, recipe.alpha)
    }
}

/** 记一个控件的琉璃状态; 引擎没开 (没有壁纸) 时返回 null, 控件走原来的实色画法。 */
@Composable
fun rememberLiuli(recipe: LiuliRecipe): LiuliSkin? {
    val parent = LocalLiuliBehind.current ?: return null
    val inks = liuliInks()
    val px = LocalDensity.current.density
    return remember(recipe, parent, inks, px) { LiuliSkin(recipe, parent, inks, px) }
}

private fun saturationFilter(s: Float): ColorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(s) })

/**
 * 画材质: 量位置 -> 投影 -> 裁形 -> (自己取样: 真模糊 + 饱和 + 叠色 + 噪声, 31 以下退成算出的合成色; 嵌套: 只铺叠色) -> 描边。
 * 投影在件外, 所以在 clip 前。
 */
@Composable
fun Modifier.liuli(skin: LiuliSkin, shape: Shape, blurBehind: Boolean = true): Modifier {
    val look = skin.look
    val r = skin.recipe
    var m = onGloballyPositioned { skin.rect = it.boundsInRoot() }
    m = when (r.shadow) {
        LiuliDepth.None -> m
        LiuliDepth.Card -> m.dropShadow(shape, CARD_SHADOW)
        LiuliDepth.Float -> m.dropShadow(shape, FLOAT_SHADOW)
    }
    m = m.clip(shape)
    val haze = LocalBackdrop.current
    m = when {
        // 另一个窗口 (弹层的 Dialog) 里模糊由 WindowGlass 做, 这里只铺叠色
        skin.sampled && !blurBehind -> m.background(look.fill)
        skin.sampled && haze != null -> {
            val style = remember(r, look.fill, look.estimate) {
                HazeBlurStyle {
                    blurRadius(cssBlur(r.blurPx))
                    noiseFactor(NOISE)
                    backgroundColor(Liuli.base)
                    colorEffects(listOf(HazeColorEffect.colorFilter(saturationFilter(r.saturation)), HazeColorEffect.tint(look.fill)))
                    fallbackColorEffect(HazeColorEffect.tint(look.estimate))
                }
            }
            m.hazeBlur(HazeInput.Sources(haze), style)
        }
        skin.sampled -> m.background(look.estimate)
        look.fill.alpha > 0f -> m.background(look.fill)
        else -> m
    }
    return look.edge?.let { m.border(1.dp, it, shape) } ?: m
}

/** 让子件知道身后是这层, 并把这处算出的字色交给子件 (Text / Icon 取 Aioa.colors.text / textSecondary)。 */
@Composable
fun LiuliContent(skin: LiuliSkin, content: @Composable () -> Unit) {
    val t = Aioa.tokens
    val look = skin.look
    val tokens = remember(t, look.ink, look.ink2, look.ink3) {
        t.copy(colors = t.colors.copy(text = look.ink, textSecondary = look.ink2, textTertiary = look.ink3))
    }
    CompositionLocalProvider(LocalLiuliBehind provides skin.behind, LocalTokens provides tokens, content = content)
}

/**
 * 一块琉璃件: 引擎开着时按配方画材质并把字色交给内容; 没开时 fallback 画原来的样子。
 * kit 的面 (承载层, 卡, 弹层, 输入框) 都经它。
 */
@Composable
fun LiuliBox(
    recipe: LiuliRecipe,
    shape: Shape,
    modifier: Modifier = Modifier,
    fallback: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit,
) {
    val skin = rememberLiuli(recipe)
    if (skin == null) { Box(modifier.then(fallback), content = content); return }
    LiuliContent(skin) { Box(modifier.liuli(skin, shape), content = content) }
}

/**
 * 控件写法: 引擎开着时 content 拿到画材质的 Modifier (挂在控件的根上), 并在这处的字色里组合;
 * 没开时拿到空 Modifier, 控件自己画原来的样子。engine 告诉控件现在是不是琉璃。
 */
@Composable
fun WithLiuli(recipe: LiuliRecipe, shape: Shape, blurBehind: Boolean = true, content: @Composable (skin: Modifier, engine: Boolean) -> Unit) {
    val skin = rememberLiuli(recipe)
    if (skin == null) content(Modifier, false) else LiuliContent(skin) { content(Modifier.liuli(skin, shape, blurBehind), true) }
}
