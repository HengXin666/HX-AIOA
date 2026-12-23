package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

private const val OUT = "build/outputs/roborazzi/theme"

// 语义令牌色板 (#500): 默认主题每个令牌一格, 标名字与值; 与 Web 的 node tools/theme/palette-shot.mjs 并排对照
private fun hex(c: Color): String {
    val argb = c.toArgb()
    val alpha = argb ushr 24
    return "#%06X".format(argb and 0xFFFFFF) + if (alpha == 0xFF) "" else "%02X".format(alpha)
}

@OptIn(ExperimentalTestApi::class)
class ThemePaletteShotTest {
    @Test
    fun palette() {
        for (dark in listOf(false, true)) runDesktopComposeUiTest(260, 500) {
            setContent {
                AioaTheme(Appearance(dark = dark)) {
                    val c = Aioa.colors
                    val label = TextStyle(color = c.text, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                    Column(Modifier.fillMaxSize().background(c.background).padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        BasicText("android ${HxUi.SKIN} ${if (dark) "dark" else "light"}", style = label)
                        for (t in ThemeToken.entries) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Box(Modifier.size(40.dp, 18.dp).background(c[t]))
                            BasicText("${t.key} ${hex(c[t])}", style = label)
                        }
                    }
                }
            }
            onRoot().captureRoboImage("$OUT/palette-${if (dark) "dark" else "light"}.png")
        }
    }
}
