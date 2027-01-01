package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.AioaThemeSeed
import com.hengxin.aioa.kit.aioaTokensOf
import com.hengxin.aioa.ui.settings.ThemeInput
import com.hengxin.aioa.ui.settings.ThemeMode
import com.hengxin.aioa.ui.settings.lookState
import com.hengxin.aioa.ui.settings.withTheme
import com.hengxin.hxui.Appearance
import com.hengxin.hxui.HxSeed
import com.hengxin.hxui.HxShellLook
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 切点 ui.theme.resolve 的安卓 core: 与协议读同一份样例 (server/test/theme-resolve.test.ts), 同输入同结果; want 里的对象只核写出的键
private val FX = File("../../../protocol/fixtures/theme")

class ThemeResolveTest {
    private fun JSONObject.strMap(): Map<String, String> = keys().asSequence().associateWith { getString(it) }
    private fun JSONArray.strs(): List<String> = (0 until length()).map { getString(it) }

    private val resolveFx = JSONObject(File(FX, "resolve.json").readText())
    private val catalog = resolveFx.getJSONObject("themes").let { t -> t.keys().asSequence().associateWith { ThemeModel.theme(t.getJSONObject(it))!! } }

    private fun wallJson(w: ThemeWall?): Any = w?.let {
        JSONObject().put("region", it.region).put("src", it.src).put("fit", it.fit).put("position", it.position).put("opacity", it.opacity).put("blur", it.blur).put("overlayOpacity", it.overlayOpacity).apply { it.overlay?.let { o -> put("overlay", o) } }
    } ?: JSONObject.NULL

    private fun num(v: Any?) = (v as Number).toDouble()

    @Test
    fun 三色扩十四个seed与协议一致() {
        val cases = JSONObject(File(FX, "seeds-from3.json").readText()).getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            assertEquals(c.getJSONObject("want").strMap(), ThemeColor.seedsFrom3(c.getString("bg"), c.getString("fg"), c.getString("accent")), c.getString("bg"))
        }
    }

    @Test
    fun 合成与协议同输入同结果() {
        val cases = resolveFx.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val name = c.getString("name")
            val input = c.getJSONObject("input")
            val mode = input.getString("mode")
            val tweakRaw = input.opt("tweak")
            val (tweak, ignored) = ThemeModel.tweak(tweakRaw)
            val a11y = input.optJSONObject("a11y")?.let { ThemeA11y(it.optBoolean("reduceMotion"), it.optBoolean("reduceTransparency")) }
            val r = ThemeResolve.resolve(mode, catalog, ThemeModel.pick(input.optJSONObject("pick")), tweak.takeIf { tweakRaw != null }, ignored, a11y)
            val want = c.getJSONObject("want")
            for (k in want.keys()) {
                val w = want.get(k)
                when (k) {
                    "seedsFrom" -> assertEquals(AioaThemeSeed.DEFAULT.getValue(mode), r.seeds, "$name seeds")
                    "chain" -> assertEquals((w as JSONArray).strs(), r.chain, "$name chain")
                    "ignored" -> assertEquals((w as JSONArray).strs(), r.ignored, "$name ignored")
                    "material" -> assertEquals(w, r.material, "$name material")
                    "contrast" -> assertEquals(num(w), r.contrast, "$name contrast")
                    "size" -> assertEquals((w as Number).toInt(), r.size, "$name size")
                    "contrastFails" -> assertEquals((w as Number).toInt(), r.contrastFails, "$name fails")
                    "seeds", "overrides", "syntax" -> {
                        val got = mapOf("seeds" to r.seeds, "overrides" to r.overrides, "syntax" to r.syntax).getValue(k)
                        val wm = (w as JSONObject).strMap()
                        assertEquals(wm, wm.keys.associateWith { got[it] }, "$name $k")
                    }
                    "tokens" -> {
                        val wo = w as JSONObject
                        assertEquals(wo.keys().asSequence().associateWith { num(wo.get(it)) }, wo.keys().asSequence().associateWith { r.tokens[it] }, "$name tokens")
                    }
                    "wallpaper" -> if (w == JSONObject.NULL) assertNull(r.wallpaper, "$name wallpaper") else assertEquals((w as JSONObject).toString().let { JSONObject(it).toMap() }.mapValues { (_, v) -> if (v is Number) v.toDouble() else v }, (wallJson(r.wallpaper) as JSONObject).toMap().mapValues { (_, v) -> if (v is Number) v.toDouble() else v }, "$name wallpaper")
                    else -> error("$name: 样例里有没核的键 $k")
                }
            }
        }
    }

    @Test
    fun 用户层存取来回不变() {
        val t = ThemeTweak(mapOf("dark" to ThemeColors3("#1E1E2E", "#CDD6F4", "#F5C2E7")), 0.75, "glass", mapOf("sheetGap" to 0.0), true, null, mapOf("ui" to "noto"), 13)
        assertEquals(t to emptyList(), ThemeModel.tweak(ThemeModel.tweakJson(t)))
    }

    @Test
    fun 外观页三档材质与字号写进用户层() {
        val flat = ThemeLook.withLook(null, ShellLookPick.Flat)
        assertEquals(ShellLookPick.Flat, ThemeLook.shellLookOf(ThemeResolve.resolve("dark", emptyMap(), tweak = flat)))
        val wall = ThemeLook.withLook(flat, ShellLookPick.Wallpaper)
        assertEquals(ShellLookPick.Wallpaper, ThemeLook.shellLookOf(ThemeResolve.resolve("dark", emptyMap(), tweak = wall)))
        assertNull(ThemeLook.withLook(wall, ShellLookPick.Inset)?.tokens)
        assertNull(ThemeLook.withSize(null, AioaThemeSeed.SIZE_DEFAULT))
        assertEquals(13, ThemeResolve.resolve("dark", emptyMap(), tweak = ThemeLook.withSize(null, 13)).size)
    }

    @Test
    fun 默认深色用core默认seed交给HxTheme() {
        val a = Appearance(dark = true).withTheme(ThemeInput(null, null, emptyMap()))
        assertEquals(HxShellLook.Inset, a.look)
        assertNull(a.kt)
        assertEquals(HxSeed.color(AioaThemeSeed.DEFAULT.getValue("dark").getValue("sheet")), aioaTokensOf(a).colors.background)
        val s = ThemeInput(null, null, catalog).lookState(ThemeColor.DARK)
        assertEquals(ThemeLook.BUILTIN, s.picked)
        assertTrue(s.presets.first { it.id == "a.base--base" }.darkOnly)
        assertEquals(0, s.contrastFails)
    }

    @Test
    fun 浅色用同一个seed主题的浅色那份() {
        val a = Appearance(dark = false).withTheme(ThemeInput(null, null, emptyMap()))
        assertFalse(aioaTokensOf(a).dark)
        assertEquals(HxSeed.color(AioaThemeSeed.DEFAULT.getValue("light").getValue("sheet")), aioaTokensOf(a).colors.background)
        assertEquals(ThemeLook.BUILTIN, ThemeInput(null, null, catalog).lookState(ThemeColor.LIGHT).picked)
    }

    @Test
    fun 明暗没选过跟随系统() {
        assertEquals(ThemeMode.System, ThemeMode.of(null))
        assertEquals(ThemeMode.System, ThemeMode.of("sepia"))
        assertTrue(ThemeMode.System.dark(systemDark = true))
        assertFalse(ThemeMode.System.dark(systemDark = false))
        assertFalse(ThemeMode.Light.dark(systemDark = true))
        assertTrue(ThemeMode.Dark.dark(systemDark = false))
    }
}
