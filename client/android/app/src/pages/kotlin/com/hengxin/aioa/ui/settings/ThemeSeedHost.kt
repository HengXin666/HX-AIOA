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

/** 明暗 (同 Web 外观的主题模式, 同名同值 system / light / dark): 没选过是跟随系统; 两套颜色都来自同一个 seed 主题的深浅两份。 */
enum class ThemeMode(val key: String, val label: String, val icon: String) {
    System("system", "跟随系统", "monitor"),
    Light("light", "浅色", "sun"),
    Dark("dark", "深色", "moon");

    /** 这次画深色还是浅色; systemDark 是系统此刻的夜间模式。 */
    fun dark(systemDark: Boolean): Boolean = when (this) {
        System -> systemDark
        Light -> false
        Dark -> true
    }

    companion object {
        val DEFAULT = System

        /** 存的串 -> 模式; 没存或认不出按默认 (跟随系统)。 */
        fun of(key: String?): ThemeMode = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

/** 外观里与主题有关的三样 (Web Appearance.theme / tweak 同名): 深浅各选的主题, 用户层, 已启用主题目录。 */
data class ThemeInput(val pick: Map<String, String>?, val tweak: ThemeTweak?, val catalog: Map<String, ThemeDef>, val a11y: ThemeA11y? = null)

/** 两个模式各合成一次 (切点 ui.theme.resolve 的 core:), 同 Web themeCacheOf。 */
fun ThemeInput.resolved(mode: String): ResolvedTheme = ThemeResolve.resolve(mode, catalog, pick, tweak, a11y = a11y)

/**
 * 切点 ui.theme.apply 在安卓上的宿主: 合成结果交给 HxTheme (seed 就是皮肤, 盖过 kt / 壁纸取色 / 系统取色; 强调色仍叠在上面),
 * 深浅两份 seed 都给库, 库按 [Appearance.dark] 取; 三档材质与字号跟着当前明暗那次合成走。
 */
fun Appearance.withTheme(t: ThemeInput): Appearance {
    val dark = t.resolved(ThemeColor.DARK)
    val light = t.resolved(ThemeColor.LIGHT)
    val now = if (this.dark) dark else light
    val applied = ThemeResolve.apply(now)
    return copy(
        kt = null,
        seed = HxSeedTheme(HxSeeds.of(dark.seeds), HxSeeds.of(light.seeds), now.contrast),
        look = HxShellLook.of(ThemeLook.shellLookOf(now).key),
        material = HxMaterial.of(applied.attrs[com.hengxin.aioa.kit.AioaThemeSeed.MATERIAL_ATTR]),
        fontSize = now.size,
    )
}

/** 外观页要画的状态: 读当前明暗 (ThemeColor.DARK / LIGHT) 那次合成, 自定义三色也只看这一份。 */
fun ThemeInput.lookState(mode: String): LookThemeState {
    val r = resolved(mode)
    return LookThemeState(
        presets = ThemeLook.presets(catalog),
        picked = ThemeLook.picked(pick, mode, catalog),
        colors = ThemeLook.colorsOf(r, tweak),
        customized = tweak?.colors?.get(mode) != null,
        contrast = ThemeLook.contrastOf(tweak),
        look = ThemeLook.shellLookOf(r),
        size = r.size,
        contrastFails = r.contrastFails,
        ignored = r.ignored,
    )
}

/** 外观页的动作 -> 新的 pick / tweak; 选预设时清掉两边的自定义三色与强调色 (同 Web Themes 的 pick), 改三色只改当前明暗 mode 那份; set 第三个参数 = 要不要清强调色。 */
fun ThemeInput.lookHandler(mode: String, set: (Map<String, String>?, ThemeTweak?, Boolean) -> Unit) = LookThemeHandler(
    pick = { id -> set(ThemeLook.pickOf(id), ThemeLook.withColors(ThemeLook.withColors(tweak, ThemeColor.DARK, null), ThemeColor.LIGHT, null), true) },
    colors = { c -> set(pick, ThemeLook.withColors(tweak, mode, c), false) },
    contrast = { set(pick, ThemeLook.withContrast(tweak, it), false) },
    look = { set(pick, ThemeLook.withLook(tweak, it), false) },
    size = { set(pick, ThemeLook.withSize(tweak, it), false) },
)
