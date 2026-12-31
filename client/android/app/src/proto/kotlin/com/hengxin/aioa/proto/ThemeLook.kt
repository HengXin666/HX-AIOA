package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.AioaThemeSeed
import kotlin.math.roundToInt

/** 外观页的一个预设: 内置默认 + 已启用主题插件给的, 每个模式一组 seed 画迷你窗口 (同 Web ThemePreset)。 */
data class ThemePreset(val id: String, val name: String, val author: String?, val modes: List<String>, val seeds: Map<String, Map<String, String>>, val material: String, val fails: Int) {
    val darkOnly: Boolean get() = ThemeColor.LIGHT !in modes
}

/** 外观页三档材质 (同 HX-UI SHELL_LOOKS 与 Web SHELL_LOOK_TEXT)。 */
enum class ShellLookPick(val key: String, val label: String, val desc: String, val material: String) {
    Flat("flat", "平面", "与侧栏同一平面, 只靠间距分隔", "flat"),
    Inset("inset", "嵌板", "内嵌圆角面板, 高一阶带细边", "flat"),
    Wallpaper("wallpaper", "壁纸", "抽象壁纸, 面板半透明", "glass");

    companion object {
        val DEFAULT = Inset
    }
}

/** 外观页 (切点 ui.settings.appearance) 的纯逻辑, 照 Web core/theme-look.ts: 预设, 三色, 三档材质, 字号, 全部落到外观的 tweak, 经 ui.theme.resolve 生效。 */
object ThemeLook {
    const val UI_SETTINGS_APPEARANCE = "ui.settings.appearance"
    const val BUILTIN = "core:default"
    const val BUILTIN_NAME = "内置"
    const val BUILTIN_NOTE = "深浅都有"
    const val DARK_ONLY = "仅深色"
    private const val SHEET_GAP = "sheetGap"
    private val WALL_MATERIALS = listOf("glass", "relief")
    /** 外观页给的字号档 (同 Web LOOK_SIZES), 默认 14。 */
    val SIZES = listOf(12, 13, 14)
    const val CONTRAST_STEPS = 100
    /** 安卓没有滑块件, 对比度给五档 (0 到 100)。 */
    val CONTRAST_CHOICES = listOf(0, 25, 50, 75, 100)

    /** 合成结果是哪一档: glass / relief 是壁纸, 平面材质且缝为 0 是平面, 其余嵌板。 */
    fun shellLookOf(r: ResolvedTheme): ShellLookPick = when {
        r.material in WALL_MATERIALS -> ShellLookPick.Wallpaper
        r.material == ThemeModel.DEFAULT_MATERIAL && r.tokens[SHEET_GAP] == 0.0 -> ShellLookPick.Flat
        else -> ShellLookPick.Inset
    }

    private fun ThemeTweak.orNull(): ThemeTweak? = takeUnless { it.empty }

    /** 选一档材质: 平面 = flat + 缝 0, 嵌板 = flat, 壁纸 = glass + 壁纸开。 */
    fun withLook(tw: ThemeTweak?, look: ShellLookPick): ThemeTweak? {
        val rest = tw?.tokens.orEmpty() - SHEET_GAP
        val tokens = if (look == ShellLookPick.Flat) rest + (SHEET_GAP to 0.0) else rest
        return (tw ?: ThemeTweak()).copy(material = look.material, tokens = tokens.ifEmpty { null }, wallpaper = if (look == ShellLookPick.Wallpaper) true else null).orNull()
    }

    /** 某个模式的三色: 用户改过就用改过的, 否则取合成结果的 背景 (sheet) / 前景 (text) / 强调色。 */
    fun colorsOf(r: ResolvedTheme, tw: ThemeTweak?): ThemeColors3 {
        tw?.colors?.get(r.mode)?.let { return it }
        fun six(c: String) = c.take(7).uppercase()
        return ThemeColors3(six(r.seeds.getValue("sheet")), six(r.seeds.getValue("text")), six(r.seeds.getValue("accent")))
    }

    /** 写某个模式的三色; null 是恢复主题自己的颜色。 */
    fun withColors(tw: ThemeTweak?, mode: String, colors: ThemeColors3?): ThemeTweak? {
        val all = tw?.colors.orEmpty().let { if (colors != null) it + (mode to colors) else it - mode }
        return (tw ?: ThemeTweak()).copy(colors = all.ifEmpty { null }).orNull()
    }

    fun colorsOk(c: ThemeColors3): Boolean = listOf(c.bg, c.fg, c.accent).all(ThemeColor::isHex6)

    /** 对比度 0..1 与 0..100 互换; 没调过是默认值。 */
    fun contrastOf(tw: ThemeTweak?): Int = ((tw?.contrast ?: AioaThemeSeed.CONTRAST_DEFAULT) * CONTRAST_STEPS).roundToInt()
    fun withContrast(tw: ThemeTweak?, step: Int): ThemeTweak? = (tw ?: ThemeTweak()).copy(contrast = step.toDouble() / CONTRAST_STEPS).orNull()

    fun sizeOf(r: ResolvedTheme): Int = r.size
    fun withSize(tw: ThemeTweak?, px: Int): ThemeTweak? = (tw ?: ThemeTweak()).copy(size = px.takeIf { it != AioaThemeSeed.SIZE_DEFAULT }).orNull()

    /** 内置 + 已启用主题插件 (按名字排), 同 Web presetsOf。 */
    fun presets(catalog: Map<String, ThemeDef>): List<ThemePreset> {
        val builtin = ThemePreset(BUILTIN, BUILTIN_NAME, null, ThemeColor.MODES, AioaThemeSeed.DEFAULT, ThemeModel.DEFAULT_MATERIAL, 0)
        val own = catalog.map { (id, t) ->
            val modes = ThemeColor.MODES.filter { t.mode(it) != null }
            val seeds = modes.associateWith { m -> ThemeResolve.resolve(m, catalog, mapOf(m to id)).seeds }
            ThemePreset(id, t.name, t.author, modes, seeds, t.material, modes.sumOf { ThemeColor.contrastFails(seeds.getValue(it), it, t.mode(it)!!.overrides) })
        }
        return listOf(builtin) + own.sortedBy { it.name }
    }

    /** 外观里存的选择 -> 预设 id (选中的主题停用了算内置)。 */
    fun picked(pick: Map<String, String>?, mode: String, catalog: Map<String, ThemeDef>): String = pick?.get(mode)?.takeIf { it in catalog } ?: BUILTIN

    /** 选一个预设: 深浅两边都换成它; 内置是清掉选择。 */
    fun pickOf(id: String): Map<String, String>? = if (id == BUILTIN) null else ThemeColor.MODES.associateWith { id }
}
