package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Color

// 由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改

/** AIOA 语义令牌, 与协议 THEME_SEMANTIC 同名同序; field 是 AioaColors 的字段, null = 安卓还没有。 */
enum class ThemeToken(val key: String, val field: String?) {
    Background("background", "background"),
    Card("card", "surface"),
    Popover("popover", "popover"),
    Sidebar("sidebar", "sidebar"),
    Muted("muted", "surfaceAlt"),
    Border("border", "border"),
    Text("text", "text"),
    TextMuted("textMuted", "textSecondary"),
    Accent("accent", "accent"),
    OnAccent("onAccent", "onAccent"),
    Success("success", "success"),
    Warning("warning", "warning"),
    Danger("danger", "danger"),
    Info("info", null),
    Chart1("chart1", null),
    Chart2("chart2", null),
    Chart3("chart3", null),
    Chart4("chart4", null),
    Chart5("chart5", null),
}

/** 石墨灰阶 (material.md 3.1): 中性, 微冷 1 级; 页面底纯黑, 卡是深灰, 层次靠卡比底亮一档; 令牌不透明, 调用方常再 copy(alpha)。 */
object Graphite {
    val g0 = Color(0xFF000000) // canvas 页面底
    val g1 = Color(0xFF0E0E10) // well 下沉区, 卡里的井, 比卡暗
    val g2 = Color(0xFF1C1C1E) // slab 卡 / 砖
    val g3 = Color(0xFF2C2C2E) // raised 次按钮 / 选择片
    val g4 = Color(0xFF3A3A3C) // raised-hi 选中 / 悬停
    val g5 = Color(0xFF48484A) // knob 旋钮, 不放字
    val line = Color(0xFF2A2A2D) // 分隔线, 约等于卡 (g2) 上的白 7%
    val ink = Color(0xFFF5F5F7) // 主文字
    val inkSoft = Color(0xFF8E8E93) // 次文字 (灰元信息), g0~g3 上都 >= 4.6:1
}

/** 强调色与语义色 (material.md 3.1); 语义色降一档饱和, 纯黑底上荧光绿太刺眼。 */
object MatColor {
    val accent = Color(0xFFF43A10)
    val accentDeep = Color(0xFF4A1609) // 激活底 (T3s), 画廊对 R5 #301562 的亮度比调过
    val accentText = Color(0xFFFF7350) // g3 以上作字
    val onAccent = Color(0xFF0D0D0D) // 实心强调件上的字
    val success = Color(0xFF3DD68C)
    val successText = Color(0xFF45BE99)
    val warning = Color(0xFFEFB513)
    val danger = Color(0xFFFF5C8A)
    val info = Color(0xFF4BA3F7)
    val light = Color(0xFFFFFFFF) // 亮边 / 镜面 / 字的基色
    val shade = Color(0xFF000000) // 内阴影 / 投影
    val focusWarm = Color(0xFFFFF1D9) // 焦点环外的暖白光
}

/** 琉璃的色值: 无壁纸时的底, 暗色调兜底 (liuli.css 深色 --ll-acrylic 30,37,48), 没有取色时的主色与第三色 (#255 §4)。 */
object LiuliColor {
    val base = Color(0xFF0B0B0B)
    val tint = Color(0xFF1E2530)
    val primary = Color(0xFF5ED3C3)
    val tertiary = Color(0xFFF2B866)
}

/** 默认主题: 外观没有取色与主题插件时的令牌。 */
object Minimal {
    // 浅色取锁定版本 HX-UI 的皮肤; muted-foreground 在白底只有 3.8:1, 手机上次要字更小, 压到 #6B6B70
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
        sidebar = HxUi.light.sidebar,
        popover = HxUi.light.popover,
    )
    // 石墨灰阶 + 琉璃底与取色 (#255 §4), 由表面档位出层次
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
        sidebar = Graphite.g1,
        popover = Graphite.g2,
        scrim = Color(0xFF616161),
    )
}
