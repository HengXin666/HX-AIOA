package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.AioaThemeSeed

/** 切点 ui.theme.resolve 的结果 (同协议 ResolvedTheme)。 */
data class ResolvedTheme(
    val mode: String,
    val seeds: Map<String, String>,
    val contrast: Double,
    val material: String,
    val tokens: Map<String, Double>,
    val overrides: Map<String, String>,
    val syntax: Map<String, String>,
    val fonts: Map<String, String>,
    val size: Int,
    val wallpaper: ThemeWall?,
    val contrastFails: Int,
    val chain: List<String>,
    val ignored: List<String>,
)

/** 系统的减少动效 / 减少透明度, 合成链最外层。 */
data class ThemeA11y(val reduceMotion: Boolean = false, val reduceTransparency: Boolean = false)

/** 切点 ui.theme.apply 的结果: 宿主写的 seed 输入变量与根属性; 安卓交给 HxTheme (seed, 对比度, 材质, 字号)。 */
data class ThemeApplied(val vars: Map<String, String>, val attrs: Map<String, String>)

/**
 * 切点 ui.theme.resolve 与 ui.theme.apply 在安卓上的 core: 实现, 照协议 theme-resolve.ts 移植 (样例 resolve.json 两端同读);
 * 合成顺序 (外层盖内层): HX-UI seed 皮肤 -> core: 默认 seed (AioaThemeSeed 生成) -> 选中主题 (extends 父主题在内层) -> 用户层 -> 无障碍保护。
 */
object ThemeResolve {
    const val UI_THEME_RESOLVE = "ui.theme.resolve"
    const val UI_THEME_APPLY = "ui.theme.apply"
    const val SEED_SKIN = "seed"
    const val LAYER_HX = "hx-ui:seed"
    const val LAYER_CORE = "core:default"
    const val LAYER_USER = "user"
    const val LAYER_A11Y = "a11y"
    const val EXTENDS_MAX = 8
    private val BLUR_TOKENS = listOf("blurSidebar", "blurSurface", "blurOverlay", "noise")
    private val OPAQUE = listOf("canvas", "sidebar", "sheet", "card", "codeBg")
    private val MODE_ZH = mapOf(ThemeColor.DARK to "深色", ThemeColor.LIGHT to "浅色")

    private class Acc(val mode: String) {
        var seeds = AioaThemeSeed.HX.getValue(mode) + AioaThemeSeed.DEFAULT.getValue(mode)
        var contrast = AioaThemeSeed.CONTRAST_DEFAULT
        var material = ThemeModel.DEFAULT_MATERIAL
        var tokens = mapOf<String, Double>()
        var overrides = mapOf<String, String>()
        var syntax = mapOf<String, String>()
        var fonts = mapOf<String, String>()
        var size = AioaThemeSeed.SIZE_DEFAULT
        var wallpaper: ThemeWall? = null
        val chain = mutableListOf(LAYER_HX, LAYER_CORE)
        val ignored = mutableListOf<String>()
    }

    private fun extendsChain(id: String, catalog: Map<String, ThemeDef>, ignored: MutableList<String>): List<Pair<String, ThemeDef>> {
        val out = mutableListOf<Pair<String, ThemeDef>>()
        var cur: String? = id
        while (cur != null) {
            val t = catalog[cur]
            if (t == null) {
                ignored += if (out.isNotEmpty()) "主题 ${out.last().first} 的 extends $cur 没启用, 跳过" else "主题 $cur 没启用, 回到默认"
                break
            }
            if (out.any { it.first == cur }) {
                ignored += "主题 $cur 的 extends 成环, 停在这里"
                break
            }
            if (out.size >= EXTENDS_MAX) {
                ignored += "主题 $id 的 extends 超过 $EXTENDS_MAX 层, 更里面的不用"
                break
            }
            out += cur to t
            cur = t.extends
        }
        return out
    }

    private fun Acc.theme(id: String, t: ThemeDef, m: ThemeModeDef) {
        seeds = seeds + m.seeds.filterKeys { it !in m.locked }
        overrides = overrides + m.overrides
        syntax = syntax + m.syntax
        m.wallpaper?.let { wallpaper = it }
        material = t.material
        tokens = tokens + t.tokens
        fonts = fonts + t.fonts
        chain += "theme:$id"
    }

    private fun Acc.tweak(tw: ThemeTweak) {
        tw.colors?.get(mode)?.let { c ->
            val next = ThemeColor.seedsFrom3(c.bg, c.fg, c.accent)
            when {
                next == null -> ignored += "tweak.colors.$mode (要是三个 #RRGGBB)"
                ThemeColor.contrastFails(next, mode) > ThemeColor.contrastFails(seeds, mode, overrides) -> ignored += "tweak.colors.$mode (对比度不够, 没采用)"
                else -> seeds = next
            }
        }
        tw.contrast?.let { contrast = it }
        tw.material?.let { material = it }
        tw.tokens?.let { tokens = tokens + it }
        if (tw.wallpaper == false) wallpaper = null
        tw.overlayOpacity?.let { o -> wallpaper = wallpaper?.copy(overlayOpacity = o) }
        tw.fonts?.let { fonts = fonts + it }
        tw.size?.let { size = it }
        chain += LAYER_USER
    }

    private fun Acc.a11y(a: ThemeA11y) {
        if (a.reduceTransparency) {
            val solid = ThemeColor.solidSurfaces(seeds, mode)
            seeds = seeds + OPAQUE.associateWith { solid.getValue(it) }
            tokens = tokens + BLUR_TOKENS.associateWith { 0.0 }
            wallpaper = null
        }
        if (a.reduceMotion) tokens = tokens + ("motionScale" to 0.0)
        if (a.reduceTransparency || a.reduceMotion) chain += LAYER_A11Y
    }

    /** ui.theme.resolve 的 core: 实现; tweak 为 null 时没有用户层, tweakIgnored 是解析本机存储时丢掉的键。 */
    fun resolve(mode: String, catalog: Map<String, ThemeDef>, pick: Map<String, String>? = null, tweak: ThemeTweak? = null, tweakIgnored: List<String> = emptyList(), a11y: ThemeA11y? = null): ResolvedTheme {
        val r = Acc(mode)
        pick?.get(mode)?.let { id ->
            for ((tid, t) in extendsChain(id, catalog, r.ignored).asReversed()) {
                val m = t.mode(mode)
                if (m != null) r.theme(tid, t, m) else r.ignored += "主题 $tid 没有${MODE_ZH[mode]}, 这一层用默认"
            }
        }
        if (tweak != null) {
            r.ignored += tweakIgnored
            r.tweak(tweak)
        }
        a11y?.let { r.a11y(it) }
        val fails = ThemeColor.contrastFails(r.seeds, mode, r.overrides, r.wallpaper?.overlay)
        return ResolvedTheme(mode, r.seeds, r.contrast, r.material, r.tokens, r.overrides, r.syntax, r.fonts, r.size, r.wallpaper, fails, r.chain, r.ignored)
    }

    /** ui.theme.apply 的 core: 实现: 合成结果 -> seed 皮肤的输入变量与根属性 (同协议 applyTheme)。 */
    fun apply(r: ResolvedTheme): ThemeApplied {
        val vars = ThemeColor.SEEDS.associate { AioaThemeSeed.VARS.getValue(it) to r.seeds.getValue(it) } +
            mapOf(AioaThemeSeed.CONTRAST_VAR to r.contrast.toString(), AioaThemeSeed.FONT_SIZE_VAR to "${r.size}px")
        return ThemeApplied(vars, mapOf("data-skin" to SEED_SKIN, AioaThemeSeed.MATERIAL_ATTR to r.material, "data-hx-mode" to r.mode))
    }
}
