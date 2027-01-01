package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Color
import com.hengxin.hxui.*

// 由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改

/** 主题插件契约 1.0 的令牌名 -> 语义令牌; 契约 1.1 起是别名, 不是语义令牌名的 (surface, surfaceAlt, textSecondary) 保留一个版本后废弃, 与协议 THEME_LEGACY 同表。 */
val THEME_LEGACY: Map<String, List<ThemeToken>> = mapOf(
    "background" to listOf(ThemeToken.Background),
    "surface" to listOf(ThemeToken.Card, ThemeToken.Popover),
    "surfaceAlt" to listOf(ThemeToken.Muted),
    "border" to listOf(ThemeToken.Border),
    "text" to listOf(ThemeToken.Text),
    "textSecondary" to listOf(ThemeToken.TextMuted),
    "accent" to listOf(ThemeToken.Accent),
    "onAccent" to listOf(ThemeToken.OnAccent),
    "success" to listOf(ThemeToken.Success),
    "warning" to listOf(ThemeToken.Warning),
    "danger" to listOf(ThemeToken.Danger),
)

/** 默认深色主题的语义令牌色值 (ARGB), 给不能用 Compose 的地方 (:link 进程画通知头像); const 编译期内联, 不加载 Compose 类。 */
object ThemeDarkArgb {
    const val BACKGROUND = 0xFF1D2127.toInt()
    const val CARD = 0xFF25292F.toInt()
    const val POPOVER = 0xFF25292F.toInt()
    const val SIDEBAR = 0xFF181C22.toInt()
    const val MUTED = 0xFF2F333A.toInt()
    const val BORDER = 0xFF363940.toInt()
    const val TEXT = 0xFFEDEEF2.toInt()
    const val TEXT_MUTED = 0xFFACB1BA.toInt()
    const val ACCENT = 0xFF5ED3C3.toInt()
    const val ON_ACCENT = 0xFF0D0D0D.toInt()
    const val SUCCESS = 0xFF3DD68C.toInt()
    const val WARNING = 0xFFEFB513.toInt()
    const val DANGER = 0xFFFF5C8A.toInt()
}

/** AIOA 默认主题: 外观没有取色与主题插件时的令牌。 */
object Minimal {
    // 浅色取锁定版本 HX-UI 的皮肤; muted-foreground 在白底只有 3.8:1, 手机上次要字更小, 压到 #6B6B70; 琉璃材质 acrylic 取白底, 深色字压在浅色玻璃上, 不沿用深色兜底; 成功 / 警告作小字加深到 >= 4.5:1 (#727, 同 Web index.css --aioa-*-text), 深色不写即同原色
    val light = AioaColors(
        background = HxUi.light.background,
        surface = HxUi.light.muted,
        surfaceAlt = HxUi.light.accent,
        border = HxUi.light.border,
        text = HxUi.light.foreground,
        textSecondary = Color(0xFF6B6B70),
        accent = HxUi.light.primary,
        onAccent = HxUi.light.primaryForeground,
        success = HxUi.light.success,
        warning = HxUi.light.warning,
        danger = HxUi.light.destructive,
        info = HxUi.light.info,
        chart1 = HxUi.light.info,
        chart2 = HxUi.light.chart2,
        chart3 = HxUi.light.chart3,
        chart4 = HxUi.light.chart4,
        chart5 = HxUi.light.chart5,
        sidebar = HxUi.light.sidebar,
        acrylic = HxUi.light.background,
        popover = HxUi.light.popover,
        successText = Color(0xFF0F733C),
        warningText = Color(0xFF8B5909),
    )
    // 石墨灰阶 + 琉璃底与取色 (#255 §4), 由表面档位出层次; 图表第一系列同 Web ink 皮肤改用 info 蓝
    val dark = AioaColors(
        background = LiuliColor.base,
        surface = Graphite.g2,
        surfaceAlt = Graphite.g3,
        border = Graphite.line,
        text = Graphite.ink,
        textSecondary = Graphite.inkSoft,
        accent = LiuliColor.primary,
        onAccent = MatColor.onAccent,
        tertiary = LiuliColor.tertiary,
        success = MatColor.success,
        warning = MatColor.warning,
        danger = MatColor.danger,
        info = HxUi.dark.info,
        chart1 = HxUi.dark.info,
        chart2 = HxUi.dark.chart2,
        chart3 = HxUi.dark.chart3,
        chart4 = HxUi.dark.chart4,
        chart5 = HxUi.dark.chart5,
        sidebar = Graphite.g1,
        popover = Graphite.g2,
        scrim = Color(0xFF616161),
    )
}

/** AIOA 的皮肤, 经 HxTheme(overrides = AioaSkin) 注入 HX-UI-KT。 */
val AioaSkin = HxSkin(Minimal.light, Minimal.dark)

/** 默认圆角 (#533): 用户没改过时的外观圆角, 同 Web HX-UI --radius (check:theme 核对); 库的 DEFAULT_RADIUS 不是 AIOA 的默认。 */
const val APPEARANCE_RADIUS_DEFAULT: Int = 12
