package com.hengxin.aioa.gallery

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.aioa.kit.Appearance
import org.jetbrains.skia.EncodedImageFormat
import java.io.File

private const val CHAT_SCALE = 2f
private const val CHAT_W = 390
private const val CHAT_H = 844
private const val CHAT_END_MS = 16_200L
private const val CHAT_STEP_MS = 40L
private const val CHAT_EVERY = 2

/** 聊天样张的逐帧截图: 按 40ms 推进虚拟时间, 每 80ms 存一帧 (frames/0000.png ...), 另存几张关键帧。参数为输出目录。 */
fun main(args: Array<String>) {
    val out = File(args.firstOrNull() ?: "build/chat").apply { mkdirs() }
    val frames = File(out, "frames").apply { deleteRecursively(); mkdirs() }
    for (dark in listOf(true, false)) {
        val scene = ImageComposeScene((CHAT_W * CHAT_SCALE).toInt(), (CHAT_H * CHAT_SCALE).toInt(), Density(CHAT_SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(CHAT_SCALE)) { AioaTheme(Appearance(dark = dark)) { ChatDemo() } }
        }
        val keys = mapOf(1_400L to "typing", 5_200L to "agent-read", 7_000L to "agent-tool", 9_000L to "agent-writing", 11_000L to "menu", 12_000L to "toast", 13_600L to "dock", 16_000L to "end")
        var t = 0L
        var n = 0
        while (t <= CHAT_END_MS) {
            val img = scene.render(t * 1_000_000)
            val tag = if (dark) "dark" else "light"
            if (dark && (t / CHAT_STEP_MS) % CHAT_EVERY == 0L) File(frames, "%04d.png".format(n++)).writeBytes(img.encodeToData(EncodedImageFormat.PNG)!!.bytes)
            keys[t]?.let { File(out, "chat-$it-$tag.png").writeBytes(img.encodeToData(EncodedImageFormat.PNG)!!.bytes) }
            t += CHAT_STEP_MS
        }
        scene.close()
    }
    println("输出到 ${out.path}")
}
