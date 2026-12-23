// HX-UI-KT (#1107): 安卓的 HX-UI 皮, 规范 docs/design/ui-spec/hx-ui-kt.md。与 HX-UI-Qt 同一套中性阶: 近黑实色底, 三档表面, 发丝边, 一个品牌色; 不铺壁纸, 不发光。
package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Color

/** 品牌色两档 (待主人定稿): Ink 同 HX-UI 锁定皮肤 ink (黑白), Indigo 同 HX-UI-Qt 默认截图的靛蓝。 */
enum class HxKtSkin(val brand: Color, val onBrand: Color, val tertiary: Color) {
    Ink(Color(0xFFF4F4F5), Color(0xFF0B0B0D), Color(0xFFF5AE39)),
    Indigo(Color(0xFF8B8DF9), Color(0xFF0B0B0D), Color(0xFFF5AE39)),
}

/** HX-UI-KT 中性阶 (深色): 底 < 卡 < 浮层 < 次要底, 每档亮约 4%; 字三档 100 / 64 / 42%。 */
object HxKt {
    val canvas = Color(0xFF0B0B0D)
    val raised = Color(0xFF141417)
    val overlay = Color(0xFF1B1B1F)
    val muted = Color(0xFF232328)
    val line = Color(0xFF26262B)
    val hairline = Color.White.copy(alpha = 0.07f)
    val text = Color(0xFFF4F4F5)
    val text2 = Color(0xFFA1A1AA)
    val text3 = Color(0xFF6E6E76)
    // 琉璃件在没有壁纸时按档铺 acrylic x α 叠在底上: Standard 0.34 ≈ raised, Pill 0.5 ≈ overlay, Dialog 0.74 ≈ muted
    val acrylic = Color(0xFF2E2E34)
    // Ink 皮自己的气泡
    val self = Color(0xFF2C2C32)

    fun dark(skin: HxKtSkin) = AioaColors(
        background = canvas,
        surface = raised,
        surfaceAlt = muted,
        border = line,
        text = text,
        textSecondary = text2,
        accent = skin.brand,
        onAccent = skin.onBrand,
        success = HxUi.dark.success,
        warning = HxUi.dark.warning,
        danger = HxUi.dark.destructive,
        info = HxUi.dark.info,
        chart1 = HxUi.dark.info,
        chart2 = HxUi.dark.chart2,
        chart3 = HxUi.dark.chart3,
        chart4 = HxUi.dark.chart4,
        chart5 = HxUi.dark.chart5,
        sidebar = canvas,
        popover = overlay,
        scrim = Color.Black,
        tertiary = skin.tertiary,
        acrylic = acrylic,
        primaryContainer = skin.brand.copy(alpha = 0.14f),
        onPrimaryContainer = text,
        textTertiary = text3,
        surfaceHigh = muted,
        secondaryContainer = Color.White.copy(alpha = 0.08f),
        onSecondaryContainer = text,
        tertiaryContainer = skin.tertiary.copy(alpha = 0.16f),
        onTertiaryContainer = text,
        hairline = hairline,
        glow = 0f,
    )
}
