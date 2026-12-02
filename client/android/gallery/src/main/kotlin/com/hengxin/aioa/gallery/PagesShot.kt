package com.hengxin.aioa.gallery

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.aioa.kit.Appearance
import org.jetbrains.skia.EncodedImageFormat
import java.io.File

private const val P_SCALE = 2f
private const val P_W = 390
private const val P_H = 844
private const val P_SETTLE_MS = 1600L
private const val P_FRAME_MS = 100L

/** 页面布局样张 (#230): 手机宽度一屏一张, 亮暗各一套。参数为输出目录。 */
val PAGE_SCREENS: List<Pair<String, @Composable () -> Unit>> = listOf(
    "1-overview" to { PgOverview() },
    "2-resources" to { PgResources() },
    "3-me" to { PgMe() },
    "4-notify" to { PgNotify() },
    "5-github" to { PgGithub() },
    "6-states" to { PgStates() },
    "7-plugin" to { PgPlugin() },
    // 第三批 (#230): 页面内部布局
    "8-source-add" to { PgSourceAdd() },
    "9-docker" to { PgDocker() },
    "10-drive" to { PgDrive() },
    "11-transfers" to { PgDriveTransfers() },
    "12-agent" to { PgAgent() },
    "13-todo" to { PgTodoSheet() },
    "14-report" to { PgReport() },
)

/** 画廊 "页面布局" 页: 每屏放进手机高的框里, 框内的页自己滚动, 不与画廊外层的滚动套在一起。 */
@Composable
fun PagesGallery() {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        PAGE_SCREENS.forEach { (name, page) ->
            Text(name, c.textSecondary, 12)
            Box(Modifier.fillMaxWidth().height(P_H.dp).clip(RoundedCornerShape(AioaShape.container)).border(HAIRLINE_W, c.border, RoundedCornerShape(AioaShape.container))) { page() }
        }
    }
}

private val HAIRLINE_W = 1.dp

fun main(args: Array<String>) {
    val out = File(args.firstOrNull() ?: "build/pages").apply { mkdirs() }
    for (dark in listOf(true, false)) for ((name, page) in PAGE_SCREENS) {
        val scene = ImageComposeScene((P_W * P_SCALE).toInt(), (P_H * P_SCALE).toInt(), Density(P_SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(P_SCALE)) { AioaTheme(Appearance(dark = dark)) { page() } }
        }
        var t = 0L
        while (t < P_SETTLE_MS) { scene.render(t * 1_000_000); t += P_FRAME_MS }
        val image = scene.render(P_SETTLE_MS * 1_000_000)
        File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }
    println("输出到 ${out.path}")
}
