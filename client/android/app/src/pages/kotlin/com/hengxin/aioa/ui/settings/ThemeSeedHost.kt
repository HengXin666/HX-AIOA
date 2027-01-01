package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.proto.ResolvedTheme
import com.hengxin.aioa.proto.ThemeA11y
import com.hengxin.aioa.proto.ThemeColor
import com.hengxin.aioa.proto.ThemeDef
import com.hengxin.aioa.proto.ThemeLook
import com.hengxin.aioa.proto.ThemeResolve
import com.hengxin.aioa.proto.ThemeTweak
import com.hengxin.hxui.Appearance
import com.hengxin.hxui.HxMaterial
import com.hengxin.hxui.HxSeedTheme
import com.hengxin.hxui.HxSeeds
import com.hengxin.hxui.HxShellLook

/** 外观里与主题有关的三样 (Web Appearance.theme / tweak 同名): 深浅各选的主题, 用户层, 已启用主题目录。 */
data class ThemeInput(val pick: Map<String, String>?, val tweak: ThemeTweak?, val catalog: Map<String, ThemeDef>, val a11y: ThemeA11y? = null)

/** 两个模式各合成一次 (切点 ui.theme.resolve 的 core:), 同 Web themeCacheOf。 */
fun ThemeInput.resolved(mode: String): ResolvedTheme = ThemeResolve.resolve(mode, catalog, pick, tweak, a11y = a11y)

/**
 * 切点 ui.theme.apply 在安卓上的宿主: 合成结果交给 HxTheme (seed 就是皮肤, 盖过 kt / 壁纸取色 / 系统取色; 强调色仍叠在上面),
 * 三档材质与字号跟着合成结果走; 安卓只画深色, 浅色那份一起给库, 将来开浅色不用改这里。
 */
fun Appearance.withTheme(t: ThemeInput): Appearance {
    val dark = t.resolved(ThemeColor.DARK)
    val light = t.resolved(ThemeColor.LIGHT)
    val applied = ThemeResolve.apply(dark)
    return copy(
        kt = null,
        seed = HxSeedTheme(HxSeeds.of(dark.seeds), HxSeeds.of(light.seeds), dark.contrast),
        look = HxShellLook.of(ThemeLook.shellLookOf(dark).key),
        material = HxMaterial.of(applied.attrs[com.hengxin.aioa.kit.AioaThemeSeed.MATERIAL_ATTR]),
        fontSize = dark.size,
    )
}

/** 外观页要画的状态 (安卓只画深色, 读深色那次合成)。 */
fun ThemeInput.lookState(): LookThemeState {
    val r = resolved(ThemeColor.DARK)
    return LookThemeState(
        presets = ThemeLook.presets(catalog),
        picked = ThemeLook.picked(pick, ThemeColor.DARK, catalog),
        colors = ThemeLook.colorsOf(r, tweak),
        customized = tweak?.colors?.get(ThemeColor.DARK) != null,
        contrast = ThemeLook.contrastOf(tweak),
        look = ThemeLook.shellLookOf(r),
        size = r.size,
        contrastFails = r.contrastFails,
        ignored = r.ignored,
    )
}

/** 外观页的动作 -> 新的 pick / tweak; 选预设时清掉两边的自定义三色与强调色 (同 Web Themes 的 pick), set 第三个参数 = 要不要清强调色。 */
fun ThemeInput.lookHandler(set: (Map<String, String>?, ThemeTweak?, Boolean) -> Unit) = LookThemeHandler(
    pick = { id -> set(ThemeLook.pickOf(id), ThemeLook.withColors(ThemeLook.withColors(tweak, ThemeColor.DARK, null), ThemeColor.LIGHT, null), true) },
    colors = { c -> set(pick, ThemeLook.withColors(tweak, ThemeColor.DARK, c), false) },
    contrast = { set(pick, ThemeLook.withContrast(tweak, it), false) },
    look = { set(pick, ThemeLook.withLook(tweak, it), false) },
    size = { set(pick, ThemeLook.withSize(tweak, it), false) },
)
