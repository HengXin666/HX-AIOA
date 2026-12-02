package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.aioa.kit.Appearance
import com.hengxin.aioa.kit.Graphite
import org.jetbrains.skia.EncodedImageFormat
import java.io.File

private const val MAT_SCALE = 2f
private const val MAT_W = 390
private const val MAT_H = 990
private const val MAT_SETTLE_MS = 800L
private const val MAT_FRAME_MS = 100L

/** 质感页截图 (只有深色, 2x)。参数为输出目录, 输出 material.png。 */
fun main(args: Array<String>) {
    val out = File(args.firstOrNull() ?: "build/material").apply { mkdirs() }
    val scene = ImageComposeScene((MAT_W * MAT_SCALE).toInt(), (MAT_H * MAT_SCALE).toInt(), Density(MAT_SCALE)) {
        CompositionLocalProvider(LocalDensity provides Density(MAT_SCALE)) {
            AioaTheme(Appearance(dark = true)) { Box(Modifier.fillMaxSize().background(Graphite.g0)) { MaterialDemo() } }
        }
    }
    var t = 0L
    while (t < MAT_SETTLE_MS) { scene.render(t * 1_000_000); t += MAT_FRAME_MS }
    val image = scene.render(MAT_SETTLE_MS * 1_000_000)
    File(out, "material.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
    scene.close()
    println("输出到 ${out.path}")
}
