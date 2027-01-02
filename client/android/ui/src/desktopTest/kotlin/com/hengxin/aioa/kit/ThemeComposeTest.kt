package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// 主题合成 (#230 #496): 与协议 composeTheme 读同一份用例 (server/test/theme-compose.test.ts), 同输入同结果
private val FIXTURE = File("../../../protocol/fixtures/theme/compose.json")
private val PLUGIN_CARD = Color(0xFF3B2A1A)

class ThemeComposeTest {
    private fun hex(s: String): Color {
        val rgb = s.substring(1, 7).toLong(16)
        val a = if (s.length == 9) s.substring(7, 9).toLong(16) else 0xFFL
        return Color(((a shl 24) or rgb).toInt())
    }

    private fun raw(o: JSONObject?): Map<String, Color> = o?.keys()?.asSequence()?.associateWith { hex(o.getString(it)) }.orEmpty()

    private fun tokens(o: JSONObject): Map<ThemeToken, Color> = raw(o).mapKeys { (k, _) -> ThemeToken.entries.first { it.key == k } }

    @Test
    fun 与协议同输入同结果() {
        val fx = JSONObject(FIXTURE.readText())
        val cases = fx.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val dark = c.getBoolean("dark")
            val base = Minimal.dark.assign(tokens(fx.getJSONObject("base").getJSONObject(if (dark) "dark" else "light")))
            val p = c.optJSONObject("plugin")
            val plugin = ThemeOverride.of(raw(p?.optJSONObject("light")), raw(p?.optJSONObject("dark")))
            val accent = c.optString("accent").takeIf { it.isNotEmpty() }?.let(::hex)
            val got = base.themed(plugin?.let { if (dark) it.dark else it.light }.orEmpty(), accent)
            // want 列出用例里每个令牌的结果: 套上去不变 = 每个令牌都对
            assertEquals(got.assign(tokens(c.getJSONObject("want"))), got, c.getString("name"))
        }
    }

    @Test
    fun 主题插件的surface在明暗两套都改卡片与浮层() {
        val theme = ThemeOverride.of(mapOf("surface" to PLUGIN_CARD), mapOf("surface" to PLUGIN_CARD))
        for (dark in listOf(false, true)) {
            val c = aioaTokensOf(Appearance(dark = dark, theme = theme)).colors
            assertEquals(listOf(PLUGIN_CARD, PLUGIN_CARD), listOf(c.surface, c.popover), "dark=$dark")
        }
    }

    @Test
    fun 用户外观在主题插件之后() {
        val theme = ThemeOverride.of(emptyMap(), mapOf("accent" to Color(0xFF1A237E), "onAccent" to Color(0xFFFFD700)))
        val t = aioaTokensOf(Appearance(dark = true, theme = theme, accent = MatColor.accent, radius = 8.dp, compact = true))
        assertEquals(listOf(MatColor.accent, MatColor.onAccent), listOf(t.colors.accent, t.colors.onAccent))
        assertEquals(AioaMetrics(radius = 8.dp, gap = 8.dp, padding = 12.dp), t.metrics)
    }

    @Test
    fun 默认圆角同Web12且在可选里() {
        // #533: 安卓默认圆角同 Web HX-UI --radius (12, check:theme 核对 design/theme.json appearance.radiusDefault)
        assertEquals(12.dp, AIOA_RADIUS)
        assertEquals(true, APPEARANCE_RADIUS_DEFAULT in APPEARANCE_RADIUS)
        assertEquals(12.dp, aioaTokensOf(Appearance(dark = true, radius = AIOA_RADIUS)).metrics.radius)
    }

    @Test
    fun 库默认皮肤只取HXUI_AIOA经overrides注入() {
        for (dark in listOf(false, true)) {
            val hx = if (dark) HxUi.dark else HxUi.light
            val c = tokensOf(Appearance(dark = dark)).colors
            assertEquals(listOf(hx.background, hx.card, hx.mutedForeground, hx.destructive), listOf(c.background, c.surface, c.textSecondary, c.danger))
            assertEquals(if (dark) Minimal.dark.background else Minimal.light.background, aioaTokensOf(Appearance(dark = dark)).colors.background)
        }
        // 钉 HX-UI-KT 所跟的 HX-UI 版本, 与 Web 锁定的 @hx/ui 一致 (#498): HX-UI-KT 0.5.0 跟 HX-UI 2.33.0
        assertEquals("2.33.0", HxUi.VERSION)
    }

    @Test
    fun 认不出的名字不算覆盖() {
        assertNull(ThemeOverride.of(mapOf("surfaceTint" to PLUGIN_CARD), mapOf("tertiary" to PLUGIN_CARD)))
    }
}
