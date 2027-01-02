// 由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改
package com.hengxin.aioa.kit

/** seed 主题的底 (同协议 theme-seed.gen.ts): 切点 ui.theme.resolve 合成链最里两层与 ui.theme.apply 的输入变量名。 */
object AioaThemeSeed {
    const val VERSION = "2.33.0"
    const val CONTRAST_DEFAULT = 0.5
    val SIZES = listOf(12, 13, 14, 15)
    const val SIZE_DEFAULT = 14
    const val CONTRAST_VAR = "--hx-contrast"
    const val FONT_SIZE_VAR = "--hx-font-size"
    const val MATERIAL_ATTR = "data-material"
    val VARS: Map<String, String> = mapOf(
        "canvas" to "--hx-seed-canvas",
        "sidebar" to "--hx-seed-sidebar",
        "sheet" to "--hx-seed-sheet",
        "card" to "--hx-seed-card",
        "border" to "--hx-seed-border",
        "text" to "--hx-seed-text",
        "textMuted" to "--hx-seed-text-muted",
        "accent" to "--hx-seed-accent",
        "accentText" to "--hx-seed-accent-text",
        "link" to "--hx-seed-link",
        "success" to "--hx-seed-success",
        "warning" to "--hx-seed-warning",
        "danger" to "--hx-seed-danger",
        "codeBg" to "--hx-seed-code-bg",
    )
    /** HX-UI seed 皮肤自己的默认 seed。 */
    val HX: Map<String, Map<String, String>> = mapOf(
        "dark" to mapOf(
            "canvas" to "#17181A",
            "sidebar" to "#17181A",
            "sheet" to "#1D1E20",
            "card" to "#222325",
            "border" to "#E6E6E317",
            "text" to "#E6E6E3",
            "textMuted" to "#A1A2A1",
            "accent" to "#5ED3C3",
            "accentText" to "#091110",
            "link" to "#5BCEE6",
            "success" to "#63CA84",
            "warning" to "#EBB353",
            "danger" to "#F26966",
            "codeBg" to "#1A1B1D",
        ),
        "light" to mapOf(
            "canvas" to "#F0F0EF",
            "sidebar" to "#F0F0EF",
            "sheet" to "#FAFAF9",
            "card" to "#FDFDFD",
            "border" to "#1C1D1F1C",
            "text" to "#1C1D1F",
            "textMuted" to "#505152",
            "accent" to "#0B7D70",
            "accentText" to "#F2FDFB",
            "link" to "#007182",
            "success" to "#008942",
            "warning" to "#BB7400",
            "danger" to "#D02B31",
            "codeBg" to "#EDEDED",
        ),
    )
    /** AIOA 的 core: 默认主题 (design/theme.json seed.default)。 */
    val DEFAULT: Map<String, Map<String, String>> = mapOf(
        "dark" to mapOf(
            "canvas" to "#181C22",
            "sidebar" to "#181C22",
            "sheet" to "#1D2127",
            "card" to "#25292F",
            "border" to "#363940",
            "text" to "#EDEEF2",
            "textMuted" to "#ACB1BA",
            "accent" to "#E4E4E7",
            "accentText" to "#18181B",
            "link" to "#4BA3F7",
            "success" to "#42C070",
            "warning" to "#F5AE39",
            "danger" to "#FC5855",
            "codeBg" to "#181C22",
        ),
        "light" to mapOf(
            "canvas" to "#F9F9F9",
            "sidebar" to "#F9F9F9",
            "sheet" to "#FFFFFF",
            "card" to "#FFFFFF",
            "border" to "#E4E4E4",
            "text" to "#0D0D0D",
            "textMuted" to "#6B6B70",
            "accent" to "#0D0D0D",
            "accentText" to "#FFFFFF",
            "link" to "#1289E7",
            "success" to "#16A356",
            "warning" to "#BB7400",
            "danger" to "#DF2225",
            "codeBg" to "#F4F4F4",
        ),
    )
}
