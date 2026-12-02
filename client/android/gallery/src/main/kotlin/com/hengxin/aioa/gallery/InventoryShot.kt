package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.aioa.kit.Appearance
import org.jetbrains.skia.EncodedImageFormat
import java.io.File

private const val INV_SCALE = 2f
private const val INV_W = 390
private const val INV_H = 2700
private const val INV_SETTLE_MS = 800L
private const val INV_FRAME_MS = 100L

/** "现用组件" 与 "规范版" 整页长图 (手机宽度, 不裁): 亮暗各一张。参数为输出目录。 */
fun main(args: Array<String>) {
    val out = File(args.firstOrNull() ?: "build/inventory").apply { mkdirs() }
    val pages: List<Pair<String, @androidx.compose.runtime.Composable () -> Unit>> = listOf("graphite" to { GraphiteDemo() }, "inventory" to { InventoryDemo() }, "standard" to { StdDemo() }, "cards" to { DataCardsDemo() }, "refkit" to { RefKitDemo() }, "liquid" to { LiquidDemo() }, "screens" to { GlassScreensDemo() })
    for ((key, page) in pages) for (dark in listOf(false, true)) {
        val scene = ImageComposeScene((INV_W * INV_SCALE).toInt(), (INV_H * INV_SCALE).toInt(), Density(INV_SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(INV_SCALE)) {
                AioaTheme(Appearance(dark = dark)) {
                    Column(Modifier.fillMaxSize().background(Aioa.colors.background).padding(16.dp)) { page() }
                }
            }
        }
        var t = 0L
        while (t < INV_SETTLE_MS) { scene.render(t * 1_000_000); t += INV_FRAME_MS }
        val image = scene.render(INV_SETTLE_MS * 1_000_000)
        File(out, "$key-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }
    println("输出到 ${out.path}")
}
