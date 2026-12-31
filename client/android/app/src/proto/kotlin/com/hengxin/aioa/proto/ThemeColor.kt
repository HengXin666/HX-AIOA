package com.hengxin.aioa.proto

import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

/** 主题插件 (hxTheme 1) 的颜色算法, 照协议 plugin-theme-color.ts 逐行移植: OKLab 换算, 叠色, 三色扩 14 seed, 对比度; 样例 seeds-from3.json 与 resolve.json 两端核同一份。 */
object ThemeColor {
    val SEEDS = listOf("canvas", "sidebar", "sheet", "card", "border", "text", "textMuted", "accent", "accentText", "link", "success", "warning", "danger", "codeBg")
    const val DARK = "dark"
    const val LIGHT = "light"
    val MODES = listOf(DARK, LIGHT)
    const val CONTRAST_TEXT = 4.5
    const val CONTRAST_UI = 3.0
    // 同协议 THEME_ON_ACCENT (theme.gen.ts)
    private val ON_ACCENT = listOf("#0D0D0D", "#FFFFFF")
    private val MODE_BASE = mapOf(DARK to "#000000", LIGHT to "#FFFFFF")
    private val SEMANTIC_HUE = mapOf("success" to 145.0, "warning" to 80.0, "danger" to 25.0)
    private val HEX6 = Regex("^#[0-9a-fA-F]{6}$")
    private val HEX = Regex("^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$")
    private const val SEMANTIC_HUE_TOLERANCE = 25.0
    private const val GAMUT_EPS = 1e-4
    private const val CHROMA_STEP = 0.004
    private const val DARK_L = 0.6
    private const val MUTED_MIX = 0.4
    private const val MUTED_STEP = 0.04
    private const val LINK_HUE_SHIFT = 30
    private const val SEMANTIC_C = 0.15

    private class Step(val canvas: Double, val card: Double, val code: Double, val border: String)
    private val STEP = mapOf(DARK to Step(-0.03, 0.035, -0.015, "1F"), LIGHT to Step(-0.03, 0.02, -0.02, "1A"))
    private val SEMANTIC_L = mapOf(DARK to 0.76, LIGHT to 0.55)

    data class Oklch(val l: Double, val c: Double, val h: Double)

    fun isHex(v: String?): Boolean = v != null && HEX.matches(v)
    fun isHex6(v: String?): Boolean = v != null && HEX6.matches(v)

    private fun toLin(c: Double) = if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    private fun toSrgb(c: Double) = if (c <= 0.0031308) 12.92 * c else 1.055 * c.pow(1 / 2.4) - 0.055
    private fun rgbOf(hex: String) = listOf(1, 3, 5).map { hex.substring(it, it + 2).toInt(16) / 255.0 }
    private fun alphaOf(hex: String) = if (hex.length == 9) hex.substring(7, 9).toInt(16) / 255.0 else 1.0
    private fun byte(c: Double) = (min(1.0, max(0.0, c)) * 255).roundToInt().toString(16).padStart(2, '0').uppercase()
    private fun hexOf(rgb: List<Double>) = "#" + rgb.joinToString("") { byte(it) }

    private fun oklab(hex: String): List<Double> {
        val (r, g, b) = rgbOf(hex).map(::toLin)
        val l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        val m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        val s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return listOf(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)
    }

    private fun linFromOklab(v: List<Double>): List<Double> {
        val (bigL, a, b) = v
        val l = (bigL + 0.3963377774 * a + 0.2158037573 * b).pow(3)
        val m = (bigL - 0.1055613458 * a - 0.0638541728 * b).pow(3)
        val s = (bigL - 0.0894841775 * a - 1.291485548 * b).pow(3)
        return listOf(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
    }

    fun toOklch(hex: String): Oklch {
        val (l, a, b) = oklab(hex)
        val h = atan2(b, a) * 180 / PI
        return Oklch(l, hypot(a, b), if (h < 0) h + 360 else h)
    }

    fun fromOklch(o: Oklch): String {
        val lum = min(1.0, max(0.0, o.l))
        var chroma = max(0.0, o.c)
        val rad = o.h * PI / 180
        fun lin() = linFromOklab(listOf(lum, chroma * cos(rad), chroma * sin(rad)))
        var rgb = lin()
        while (!rgb.all { it >= -GAMUT_EPS && it <= 1 + GAMUT_EPS } && chroma > 0) {
            chroma = max(0.0, chroma - CHROMA_STEP)
            rgb = lin()
        }
        return hexOf(rgb.map(::toSrgb))
    }

    /** t = 0 是 a, t = 1 是 b。 */
    fun mixOklab(a: String, b: String, t: Double): String {
        val x = oklab(a)
        val y = oklab(b)
        return hexOf(linFromOklab(x.indices.map { x[it] + (y[it] - x[it]) * t }).map(::toSrgb))
    }

    fun over(fg: String, bg: String): String {
        val a = alphaOf(fg)
        val f = rgbOf(fg)
        val b = rgbOf(bg)
        return hexOf(f.indices.map { f[it] * a + b[it] * (1 - a) })
    }

    fun luminance(hex: String): Double {
        val (r, g, b) = rgbOf(hex).map(::toLin)
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }

    fun contrast(a: String, b: String): Double {
        val x = max(luminance(a), luminance(b))
        val y = min(luminance(a), luminance(b))
        return (x + 0.05) / (y + 0.05)
    }

    /** 叠好后的不透明面: canvas 叠在模式底色 (或壁纸遮罩) 上, 其余叠在 canvas 上。 */
    fun solidSurfaces(seeds: Map<String, String>, mode: String, under: String? = null): Map<String, String> {
        val base = MODE_BASE.getValue(mode)
        val canvas = over(seeds.getValue("canvas"), if (under != null) over(under, base) else base)
        val sheet = over(seeds.getValue("sheet"), canvas)
        return mapOf("canvas" to canvas, "sidebar" to over(seeds.getValue("sidebar"), canvas), "sheet" to sheet, "card" to over(seeds.getValue("card"), sheet), "codeBg" to over(seeds.getValue("codeBg"), sheet))
    }

    /** 一个模式不达标的对比度对数 (同协议 modeContrast().fails)。 */
    fun contrastFails(seeds: Map<String, String>, mode: String, overrides: Map<String, String> = emptyMap(), overlay: String? = null): Int {
        val s = solidSurfaces(seeds, mode, overlay)
        val bgs = mutableListOf(s.getValue("canvas"), s.getValue("sidebar"), s.getValue("sheet"), s.getValue("card"))
        overrides["selected"]?.let { bgs += over(it, s.getValue("sheet")) }
        fun bad(fg: String, bg: String, need: Double) = (contrast(over(fg, bg), bg) * 100).roundToInt() / 100.0 < need
        var fails = bgs.count { bad(seeds.getValue("text"), it, CONTRAST_TEXT) }
        if (bad(seeds.getValue("textMuted"), s.getValue("sheet"), CONTRAST_TEXT)) fails++
        if (bad(seeds.getValue("textMuted"), s.getValue("card"), CONTRAST_TEXT)) fails++
        if (bad(seeds.getValue("accent"), s.getValue("sheet"), CONTRAST_UI)) fails++
        if (bad(seeds.getValue("accentText"), over(seeds.getValue("accent"), s.getValue("sheet")), CONTRAST_TEXT)) fails++
        return fails
    }

    private fun hueGap(a: Double, b: Double): Double {
        val d = kotlin.math.abs(a - b) % 360
        return if (d > 180) 360 - d else d
    }

    /** 语义色里按锁定处理 (不采用) 的 seed: 色相离标准太远, 或对 sheet 对比度不到 3 (同协议 lockedSemantic)。 */
    fun lockedSemantic(seeds: Map<String, String>, mode: String): List<String> {
        val sheet = solidSurfaces(seeds, mode).getValue("sheet")
        return SEMANTIC_HUE.keys.filter { k ->
            val c = toOklch(seeds.getValue(k))
            hueGap(c.h, SEMANTIC_HUE.getValue(k)) > SEMANTIC_HUE_TOLERANCE || contrast(over(seeds.getValue(k), sheet), sheet) < CONTRAST_UI
        }
    }

    fun modeOfBg(bg: String): String = if (toOklch(bg).l < DARK_L) DARK else LIGHT

    private fun onAccentOf(accent: String) = if (contrast(accent, ON_ACCENT[0]) >= contrast(accent, ON_ACCENT[1])) ON_ACCENT[0] else ON_ACCENT[1]

    /** 背景 / 前景 / 强调色 (#RRGGBB) 扩成 14 个 seed; 不合法返回 null。 */
    fun seedsFrom3(bg: String, fg: String, accent: String): Map<String, String>? {
        if (!listOf(bg, fg, accent).all(::isHex6)) return null
        val mode = modeOfBg(bg)
        val st = STEP.getValue(mode)
        val base = toOklch(bg)
        fun shade(dl: Double) = fromOklch(base.copy(l = base.l + dl))
        val canvas = shade(st.canvas)
        val card = shade(st.card)
        fun weak(c: String) = min(contrast(c, bg), contrast(c, card)) < CONTRAST_TEXT
        var t = MUTED_MIX
        var muted = mixOklab(fg, bg, t)
        while (t > 0 && weak(muted)) {
            t = max(0.0, t - MUTED_STEP)
            muted = mixOklab(fg, bg, t)
        }
        val ac = toOklch(accent)
        fun sem(k: String) = fromOklch(Oklch(SEMANTIC_L.getValue(mode), SEMANTIC_C, SEMANTIC_HUE.getValue(k)))
        return mapOf(
            "canvas" to canvas, "sidebar" to canvas, "sheet" to bg.uppercase(), "card" to card,
            "border" to "${fg.uppercase()}${st.border}", "text" to fg.uppercase(), "textMuted" to muted,
            "accent" to accent.uppercase(), "accentText" to onAccentOf(accent),
            "link" to fromOklch(ac.copy(h = (ac.h + LINK_HUE_SHIFT) % 360)),
            "success" to sem("success"), "warning" to sem("warning"), "danger" to sem("danger"), "codeBg" to shade(st.code),
        )
    }
}
