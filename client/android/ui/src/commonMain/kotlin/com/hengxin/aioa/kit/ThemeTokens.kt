package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Color

// 由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改

/** AIOA 语义令牌, 与协议 THEME_SEMANTIC 同名同序; field 是 AioaColors 的字段。 */
enum class ThemeToken(val key: String, val field: String) {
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
    Info("info", "info"),
    Chart1("chart1", "chart1"),
    Chart2("chart2", "chart2"),
    Chart3("chart3", "chart3"),
    Chart4("chart4", "chart4"),
    Chart5("chart5", "chart5"),
}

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

/** 语义令牌对应的颜色。 */
operator fun AioaColors.get(t: ThemeToken): Color = when (t) {
    ThemeToken.Background -> background
    ThemeToken.Card -> surface
    ThemeToken.Popover -> popover
    ThemeToken.Sidebar -> sidebar
    ThemeToken.Muted -> surfaceAlt
    ThemeToken.Border -> border
    ThemeToken.Text -> text
    ThemeToken.TextMuted -> textSecondary
    ThemeToken.Accent -> accent
    ThemeToken.OnAccent -> onAccent
    ThemeToken.Success -> success
    ThemeToken.Warning -> warning
    ThemeToken.Danger -> danger
    ThemeToken.Info -> info
    ThemeToken.Chart1 -> chart1
    ThemeToken.Chart2 -> chart2
    ThemeToken.Chart3 -> chart3
    ThemeToken.Chart4 -> chart4
    ThemeToken.Chart5 -> chart5
}

/** 语气 (与插件界面 ViewTone 同名, 颜色只表状态): text 是文字的语义令牌 (null 不着色), 与 Web KIT_TEXT 同表。 */
enum class KitTone(val key: String, val text: ThemeToken?) {
    Default("default", null),
    Muted("muted", ThemeToken.TextMuted),
    Primary("primary", ThemeToken.Info),
    Success("success", ThemeToken.Success),
    Warning("warning", ThemeToken.Warning),
    Danger("danger", ThemeToken.Danger),
}

/** 多个对象 (群, 主机, Agent) 按序取色: 蓝, 琥珀, 青, 品红, 绿, 冷暖交替; 与 Web SERIES, 协议 THEME_SERIES 同序同色。 */
val THEME_SERIES: List<ThemeToken> = listOf(ThemeToken.Info, ThemeToken.Chart3, ThemeToken.Chart2, ThemeToken.Chart4, ThemeToken.Chart5)

/** 第 i 号系列色, 超出时循环; 插件界面的 series 与 Web seriesOf 取同一个令牌。 */
fun AioaColors.series(i: Int): Color = this[THEME_SERIES[i.mod(THEME_SERIES.size)]]

/** 按语义令牌改对应字段, 没给的沿用。 */
fun AioaColors.assign(o: Map<ThemeToken, Color>): AioaColors = copy(
    background = o[ThemeToken.Background] ?: background,
    surface = o[ThemeToken.Card] ?: surface,
    popover = o[ThemeToken.Popover] ?: popover,
    sidebar = o[ThemeToken.Sidebar] ?: sidebar,
    surfaceAlt = o[ThemeToken.Muted] ?: surfaceAlt,
    border = o[ThemeToken.Border] ?: border,
    text = o[ThemeToken.Text] ?: text,
    textSecondary = o[ThemeToken.TextMuted] ?: textSecondary,
    accent = o[ThemeToken.Accent] ?: accent,
    onAccent = o[ThemeToken.OnAccent] ?: onAccent,
    success = o[ThemeToken.Success] ?: success,
    warning = o[ThemeToken.Warning] ?: warning,
    danger = o[ThemeToken.Danger] ?: danger,
    info = o[ThemeToken.Info] ?: info,
    chart1 = o[ThemeToken.Chart1] ?: chart1,
    chart2 = o[ThemeToken.Chart2] ?: chart2,
    chart3 = o[ThemeToken.Chart3] ?: chart3,
    chart4 = o[ThemeToken.Chart4] ?: chart4,
    chart5 = o[ThemeToken.Chart5] ?: chart5,
)

/** 石墨灰阶 (material.md 3.1, #780 调亮): 冷调深灰 (oklch 色相 262, 彩度 0.013), 不用纯黑; 卡比底亮一档, 侧栏与井比底暗一档; 两端共用 (Web 深色经 web.skins.ink.dark 引用); 令牌不透明, 调用方常再 copy(alpha)。 */
object Graphite {
    val g0 = Color(0xFF1D2127) // canvas 页面底, 同 LiuliColor.base
    val g1 = Color(0xFF181C22) // well 下沉区, 卡里的井, 比卡暗
    val g2 = Color(0xFF25292F) // slab 卡 / 砖
    val g3 = Color(0xFF2F333A) // raised 次按钮 / 选择片
    val g4 = Color(0xFF3B3F45) // raised-hi 选中 / 悬停
    val g5 = Color(0xFF4F535A) // knob 旋钮, 不放字
    val line = Color(0xFF363940) // 分隔线, 约等于卡 (g2) 上的白 8%
    val ink = Color(0xFFEDEEF2) // 主文字
    val inkSoft = Color(0xFFACB1BA) // 次文字 (灰元信息), g0~g4 上都 >= 4.9:1; 主文字 ink 在 g4 上 9.1:1
}

/** 强调色与语义色 (material.md 3.1); 语义色降一档饱和, 深底上荧光绿太刺眼。 */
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

/** 琉璃的色值: 无壁纸时的底 (#780 起是冷调深灰, 同 Graphite.g0), 暗色调兜底 (比底亮一档, 玻璃才浮得起来), 没有取色时的主色与第三色 (#255 §4)。 */
object LiuliColor {
    val base = Color(0xFF1D2127)
    val tint = Color(0xFF2A303B)
    val primary = Color(0xFF5ED3C3)
    val tertiary = Color(0xFFF2B866)
}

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

/** 用户外观 (#230 合成顺序的最后一层), 字段与安卓 AppearancePrefs 同名: 强调色 (两端唯一的一组颜色选择, #780; 不选 = 皮肤自己的), 圆角, 紧凑; 与 Web APPEARANCE 同表。 */
val APPEARANCE_ACCENTS: List<Color> = listOf(Color(0xFF10A37F), Color(0xFF3A7BF6), Color(0xFFD97757), Color(0xFFA86BFF))
val APPEARANCE_RADIUS: List<Int> = listOf(8, 12, 16, 20, 24)

/** 默认主题: 外观没有取色与主题插件时的令牌。 */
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
