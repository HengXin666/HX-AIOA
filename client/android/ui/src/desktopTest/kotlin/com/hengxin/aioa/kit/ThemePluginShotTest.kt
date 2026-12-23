package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

private const val OUT = "build/outputs/roborazzi/theme"

// 主题插件 (#496): 同一份插件亮暗各一张, 与没有插件的并排看; 色块行是 卡片 / 浮层 / 次要底 / 强调
private val SAMPLE = ThemeOverride.of(
    light = mapOf("background" to Color(0xFFFFF8F0), "surface" to Color(0xFFFFE8CC), "surfaceAlt" to Color(0xFFFFD8A8), "accent" to Color(0xFFD9480F)),
    dark = mapOf("background" to Color(0xFF14110F), "surface" to Color(0xFF2B2118), "surfaceAlt" to Color(0xFF3D2E20), "accent" to Color(0xFFFF922B)),
)

@OptIn(ExperimentalTestApi::class)
class ThemePluginShotTest {
    @Test
    fun withAndWithoutPlugin() {
        for (dark in listOf(false, true)) for ((name, theme) in listOf("none" to null, "plugin" to SAMPLE)) runDesktopComposeUiTest(400, 760) {
            setContent {
                AioaTheme(Appearance(dark = dark, theme = theme)) {
                    Column(Modifier.fillMaxSize().background(Aioa.colors.background)) {
                        val c = Aioa.colors
                        Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf(c.surface, c.popover, c.surfaceAlt, c.accent).forEach { Box(Modifier.size(40.dp).background(it)) }
                        }
                        KitPage("比价", subtitle = "5 项监控, 2 项降价", icon = "tag", onBack = {}, scroll = false) {
                            KitStats(listOf(KitStat("5 项", "监控"), KitStat("2 项", "降价", KitTone.Success)))
                            KitRowGroup {
                                KitRow("显卡 5090", "京东 · 自营", value = "¥19,999", valueTone = KitTone.Success, onClick = {})
                                KitRow("固态 2TB", "天猫 · 旗舰店", value = "¥899")
                            }
                            KitActions(listOf(KitButton("刷新", KitTone.Primary) { it() }))
                        }
                    }
                }
            }
            onRoot().captureRoboImage("$OUT/$name-${if (dark) "dark" else "light"}.png")
        }
    }
}
