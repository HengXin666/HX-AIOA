package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.materialkolor.palettes.CorePalette
import com.materialkolor.palettes.TonalPalette

/** 颜色令牌, 组件只引用这里的名字, 不写死色值。 */
@Immutable
data class AioaColors(
    val background: Color,
    val surface: Color,
    val surfaceAlt: Color,
    val border: Color,
    val text: Color,
    val textSecondary: Color,
    val accent: Color,
    val onAccent: Color,
    val success: Color,
    val warning: Color,
    val danger: Color,
    // 侧栏底, 浮层 (菜单) 底, 遮罩; 主题插件没给时按明暗取默认
    val sidebar: Color = background,
    val popover: Color = surface,
    val scrim: Color = Color.Black,
    // 页面底; null = 用 background, 有壁纸时为透明 (见 Wallpaper.kt 的 page)
    val canvas: Color? = null,
    // 第三色 (#255 §4): 名字, @我 淡底, 计数角标; 主色就是 accent
    val tertiary: Color = MatColor.warning,
    // 琉璃亚克力底 (玻璃的暗色调); 有壁纸取色时由主色混进中性色调得来
    val acrylic: Color = Liuli.tint,
    // 琉璃选中态 (M3 primaryContainer / onPrimaryContainer): 当前工作区, 分段选中; 没有壁纸取色时用主色 24% (panel.css .liuli-seg__item.is-active 的回退)
    val primaryContainer: Color = accent.copy(alpha = 0.24f),
    val onPrimaryContainer: Color = text,
    // 琉璃的其余 M3 角色 (暗色, qqnt-liuli-theme palette.css): 弱化字 on-glass-3 (时间), 时间分隔底 surface-high,
    // 管理员标签 secondaryContainer, 群主标签与 @我 tertiaryContainer; 深色由 [m3Roles] 从主色派生, 亮色不做琉璃, 只是兜底
    val textTertiary: Color = textSecondary,
    val surfaceHigh: Color = surfaceAlt,
    val secondaryContainer: Color = accent.copy(alpha = 0.16f),
    val onSecondaryContainer: Color = text,
    val tertiaryContainer: Color = tertiary.copy(alpha = 0.24f),
    val onTertiaryContainer: Color = text,
)

/** 尺寸令牌: 圆角, 间距, 是否紧凑。 */
@Immutable
data class AioaMetrics(
    val radius: Dp,
    val gap: Dp,
    val padding: Dp,
)

@Immutable
data class AioaTokens(val colors: AioaColors, val metrics: AioaMetrics, val dark: Boolean)

/** 用户在设置页可改的外观, 只是对默认令牌的覆盖。 */
@Immutable
data class Appearance(
    val dark: Boolean = false,
    val accent: Color? = null,
    val radius: Dp = DEFAULT_RADIUS,
    val compact: Boolean = false,
    // 主题插件 (core.theme.base) 覆盖的颜色; 没有就是默认的极简主题
    val theme: ThemeOverride? = null,
    // 系统取色 (安卓 12+ Monet); null 用琉璃默认的主色与第三色
    val dynamic: DynamicPalette? = null,
    // 壁纸取色 (琉璃, #256); 有它时盖过系统取色
    val liuli: LiuliPalette? = null,
)

/** 系统动态取色给的两色: 主色 (选中, 主按钮, 进度) 与第三色 (名字, 角标)。 */
@Immutable
data class DynamicPalette(val primary: Color, val tertiary: Color)

/** 主题插件给的颜色覆盖: 令牌名 (AioaColors 的字段名) -> 颜色, 亮暗各一份, 没写的沿用默认。 */
@Immutable
data class ThemeOverride(val light: Map<String, Color>, val dark: Map<String, Color>)

private fun AioaColors.with(o: Map<String, Color>): AioaColors {
    if (o.isEmpty()) return this
    fun c(name: String, d: Color) = o[name] ?: d
    // 只给了强调色没给字色时按亮度补, 免得浅色强调色配白字看不清
    val accent = c("accent", accent)
    val onAccent = o["onAccent"] ?: if ("accent" in o) contrastOn(accent) else onAccent
    return AioaColors(
        background = c("background", background), surface = c("surface", surface), surfaceAlt = c("surfaceAlt", surfaceAlt),
        border = c("border", border), text = c("text", text), textSecondary = c("textSecondary", textSecondary),
        accent = accent, onAccent = onAccent, success = c("success", success),
        warning = c("warning", warning), danger = c("danger", danger),
        sidebar = c("sidebar", sidebar), popover = c("popover", popover), scrim = c("scrim", scrim),
        tertiary = c("tertiary", tertiary), acrylic = acrylic,
        primaryContainer = primaryContainer, onPrimaryContainer = onPrimaryContainer,
        textTertiary = textTertiary, surfaceHigh = surfaceHigh,
        secondaryContainer = secondaryContainer, onSecondaryContainer = onSecondaryContainer,
        tertiaryContainer = tertiaryContainer, onTertiaryContainer = onTertiaryContainer,
    )
}

/** 没有壁纸取色时的深色容器角色: 从主色重建 MCU 色调行 (a2 / a3 的 30 / 90, 与 [liuliPalette] 同口径)。 */
private fun AioaColors.m3Roles(): AioaColors {
    val core = CorePalette.of(accent.toArgb())
    fun tone(p: TonalPalette, t: Int) = Color(p.tone(t))
    return copy(
        secondaryContainer = tone(core.a2, 30), onSecondaryContainer = tone(core.a2, 90),
        tertiaryContainer = tone(core.a3, 30), onTertiaryContainer = tone(core.a3, 90),
    )
}

val DEFAULT_RADIUS = 16.dp

/** 默认主题: 浅色取锁定版本 HX-UI 的皮肤 (HxUi.SKIN), 深色是石墨灰阶 + 琉璃底与取色 (#255 §4), 由表面档位出层次。 */
object Minimal {
    // HX-UI 的 muted-foreground (#838286) 在白底只有 3.8:1, 浅灰卡上 3.5:1; 手机上次要字更小, 压到 #6B6B70 (白底 5.3:1, 卡上 >= 4.5:1)
    val light = HxUi.light.toAioa().copy(textSecondary = Color(0xFF6B6B70))
    val dark = AioaColors(
        background = Liuli.base, surface = Graphite.g2, surfaceAlt = Graphite.g3, border = Graphite.line,
        text = Graphite.ink, textSecondary = Graphite.inkSoft,
        accent = Liuli.primary, onAccent = MatColor.onAccent, tertiary = Liuli.tertiary,
        success = MatColor.success, warning = MatColor.warning, danger = MatColor.danger,
        sidebar = Graphite.g1, popover = Graphite.g2, scrim = Color(0xFF616161),
    )
}

fun HxPalette.toAioa() = AioaColors(
    background = background,
    surface = muted,
    surfaceAlt = accent,
    border = border,
    text = foreground,
    textSecondary = mutedForeground,
    accent = primary,
    onAccent = primaryForeground,
    success = success,
    warning = warning,
    danger = destructive,
    sidebar = sidebar,
    popover = popover,
)

/** 由外观设置算出最终令牌。 */
fun tokensOf(a: Appearance): AioaTokens {
    val dyn = a.dynamic
    val lp = a.liuli
    val default = when {
        !a.dark -> Minimal.light
        lp != null -> Minimal.dark.copy(
            accent = lp.primary, onAccent = lp.onPrimary, tertiary = lp.tertiary, text = lp.onGlass, textSecondary = lp.onGlass2,
            acrylic = lp.acrylic,
            primaryContainer = lp.primaryContainer, onPrimaryContainer = lp.onPrimaryContainer,
            textTertiary = lp.onGlass3, surfaceHigh = lp.surfaceHigh,
            secondaryContainer = lp.secondaryContainer, onSecondaryContainer = lp.onSecondaryContainer,
            tertiaryContainer = lp.tertiaryContainer, onTertiaryContainer = lp.onTertiaryContainer,
        )
        dyn != null -> Minimal.dark.copy(accent = dyn.primary, onAccent = contrastOn(dyn.primary), tertiary = dyn.tertiary, primaryContainer = dyn.primary.copy(alpha = 0.24f)).m3Roles()
        else -> Minimal.dark.m3Roles()
    }
    // 顺序: 默认主题 (深色含壁纸取色, 其次系统取色) -> 主题插件 -> 用户自己选的强调色
    val base = a.theme?.let { default.with(if (a.dark) it.dark else it.light) } ?: default
    val colors = a.accent?.let { base.copy(accent = it, onAccent = contrastOn(it), primaryContainer = if (lp == null) it.copy(alpha = 0.24f) else base.primaryContainer) } ?: base
    val metrics = if (a.compact) {
        AioaMetrics(radius = a.radius, gap = 8.dp, padding = 12.dp)
    } else {
        AioaMetrics(radius = a.radius, gap = 12.dp, padding = 16.dp)
    }
    return AioaTokens(colors, metrics, a.dark)
}

/** 强调色上的文字色: 近黑与白里 WCAG 对比度更高的那个 (#F43A10 上是近黑 5.1:1, 不是白 3.85:1)。 */
fun contrastOn(c: Color): Color {
    val ink = MatColor.onAccent
    val white = MatColor.light
    return if (contrastOf(c, ink) >= contrastOf(c, white)) ink else white
}

val LocalTokens = staticCompositionLocalOf { tokensOf(Appearance()) }

object Aioa {
    val tokens: AioaTokens @Composable get() = LocalTokens.current
    val colors: AioaColors @Composable get() = LocalTokens.current.colors
    val metrics: AioaMetrics @Composable get() = LocalTokens.current.metrics
}

@Composable
fun AioaTheme(appearance: Appearance, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalTokens provides tokensOf(appearance), LocalFonts provides aioaFonts(), content = content)
}
