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
    val info: Color,
    // 图表系列 1-5, 由 chartPalette 按语义挑色与补对比度
    val chart1: Color,
    val chart2: Color,
    val chart3: Color,
    val chart4: Color,
    val chart5: Color,
    // 侧栏底, 浮层 (菜单) 底, 遮罩; 主题插件没给时按明暗取默认
    val sidebar: Color = background,
    val popover: Color = surface,
    val scrim: Color = Color.Black,
    // 页面底; null = 用 background, 有壁纸时为透明 (见 Wallpaper.kt 的 page)
    val canvas: Color? = null,
    // 第三色 (#255 §4): 名字, @我 淡底, 计数角标; 主色就是 accent
    val tertiary: Color = MatColor.warning,
    // 琉璃亚克力底 (玻璃的暗色调); 有壁纸取色时由主色混进中性色调得来
    val acrylic: Color = LiuliColor.tint,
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
    // 语义色作小字 (#727): 浅色底上 HX-UI 的橙 / 绿只有约 2:1 / 3.2:1, 浅色默认主题加深到 >= 4.5:1 (同 Web --aioa-*-text); 曲线, 描边, 圆点仍用 success / warning; 深色同原色
    val successText: Color = success,
    val warningText: Color = warning,
    // HX-UI-KT (#1107): 实色表面的发丝边 (透明 = 不画), 品牌微光的 α (0 = 不发光)
    val hairline: Color = Color.Transparent,
    val glow: Float = Liuli.GLOW_ALPHA,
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
    // 聊天消息行的排法 (#797, 同 Web 外观的 chat)
    val chat: ChatLook = ChatLook.DEFAULT,
    // HX-UI-KT 皮 (#1107, 深色): 实色近黑底, 盖过壁纸取色与系统取色
    val kt: HxKtSkin? = null,
)

/** 系统动态取色给的两色: 主色 (选中, 主按钮, 进度) 与第三色 (名字, 角标)。 */
@Immutable
data class DynamicPalette(val primary: Color, val tertiary: Color)

/** 主题插件给的颜色覆盖: 语义令牌 -> 颜色, 亮暗各一份, 没写的沿用默认。 */
@Immutable
data class ThemeOverride(val light: Map<ThemeToken, Color>, val dark: Map<ThemeToken, Color>) {
    companion object {
        /** 契约 1.1 的名字经 [paletteTokens] 展开 (同 Web), 认不出的名字丢掉; 两份都空时没有覆盖。 */
        fun of(light: Map<String, Color>, dark: Map<String, Color>): ThemeOverride? {
            val l = paletteTokens(light)
            val d = paletteTokens(dark)
            return if (l.isEmpty() && d.isEmpty()) null else ThemeOverride(l, d)
        }
    }
}

/** 同协议 paletteTokens: 先展开契约 1.0 的旧名 ([THEME_LEGACY]), 再放语义令牌名 (两种都写时语义名为准)。 */
fun paletteTokens(p: Map<String, Color>): Map<ThemeToken, Color> {
    val semantic = ThemeToken.entries.associateBy { it.key }
    val legacy = p.filterKeys { it !in semantic }.flatMap { (name, c) -> THEME_LEGACY[name].orEmpty().map { it to c } }
    return legacy.toMap() + p.mapNotNull { (name, c) -> semantic[name]?.let { it to c } }
}

/** 一层覆盖: 只给了强调色没给字色时按对比度补, 免得浅色强调色配白字看不清。 */
fun AioaColors.withTokens(o: Map<ThemeToken, Color>): AioaColors {
    if (o.isEmpty()) return this
    val c = assign(o)
    return if (ThemeToken.Accent in o && ThemeToken.OnAccent !in o) c.copy(onAccent = contrastOn(c.accent)) else c
}

/** 合成顺序 (#230, 与协议 composeTheme 同): 默认主题 (HX-UI 皮肤 + AIOA 覆盖) -> 主题插件 -> 用户强调色。 */
fun AioaColors.themed(plugin: Map<ThemeToken, Color>, accent: Color?): AioaColors {
    val p = withTokens(plugin)
    return accent?.let { p.withTokens(mapOf(ThemeToken.Accent to it)) } ?: p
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

/** 由外观设置算出最终令牌。 */
fun tokensOf(a: Appearance): AioaTokens {
    val dyn = a.dynamic
    val lp = a.liuli
    val default = when {
        a.dark && a.kt != null -> HxKt.dark(a.kt)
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
    // 默认主题深色含壁纸取色, 其次系统取色
    val themed = default.themed(a.theme?.let { if (a.dark) it.dark else it.light }.orEmpty(), a.accent)
    val colors = if (a.accent != null && lp == null) themed.copy(primaryContainer = a.accent.copy(alpha = 0.24f)) else themed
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
    CompositionLocalProvider(LocalTokens provides tokensOf(appearance), LocalFonts provides aioaFonts(), LocalChatLook provides appearance.chat, content = content)
}
