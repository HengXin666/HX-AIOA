package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

/** #215: CF 额度按时段, 柱 (每段增量) + 累计线 + 从当前格开始的预计虚线 + 额度线, 悬停读数改写; 手机与平板宽度各一张。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class ComboLimitShotTest {
    private val hours = List(24) { "${(it + 8) % 24}".padStart(2, '0') + ":00" }
    private val inc = List(16) { (300 + 3000 * kotlin.math.sin(it / 15.0 * Math.PI)).toFloat() }
    private val cum = inc.runningReduce { a, b -> a + b }
    private val proj = List(9) { cum.last() + it * 3200f }

    @Test
    fun shots() {
        for ((w, tag) in listOf(390 to "phone", 820 to "tablet")) for (dark in listOf(false, true)) {
            runDesktopComposeUiTest(w, 320) {
                setContent {
                    AioaTheme(Appearance(dark = dark)) {
                        val p = chartPalette()
                        Column(Modifier.fillMaxSize().background(Aioa.colors.background).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("DO 请求", Aioa.colors.text, 15)
                            Text("按当前速度, 预计 05:40 超额", Aioa.colors.danger, 12)
                            ComboChart(
                                labels = hours,
                                series = listOf(
                                    ComboSeries("这一段", inc, p.primary, ComboKind.BAR),
                                    ComboSeries("累计", cum, p.teal),
                                    ComboSeries("预计", proj, p.teal, offset = 15, dashed = true),
                                ),
                                ticks = listOf(0, 6, 12, 18, 23),
                                limit = 100_000f,
                                limitText = "额度 100,000 次",
                                tipLabel = { "${hours[it]} - ${hours[(it + 1) % 24]}" },
                                tipValue = { s, v -> if (s.name == "这一段") "+${v.toInt()} 次" else "${v.toInt()} 次 (${"%.1f".format(v / 1000f)}%)" },
                                height = 200.dp,
                            )
                        }
                    }
                }
                onRoot().performMouseInput { moveTo(Offset(width * 0.5f, height * 0.7f)); moveTo(Offset(width * 0.55f, height * 0.7f)) }
                waitForIdle()
                onRoot().captureRoboImage("build/outputs/roborazzi/kit/combo_limit-$tag-${if (dark) "dark" else "light"}.png")
            }
        }
    }
}
