package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 待办「接下来」(#1100): 看板的接下来与编辑都是待办插件的插件界面 (#1309 #1310, TodoBoardShot / TodoItemShot 画服务端单测出的样例); 与 24-todo-board 同目录
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
// 编辑表单有 20 个字段, 比一屏高
private const val EDIT_H = 1500

class TodoNextShotTest {
    private fun shot(name: String, h: Int = H, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                }
            }
            var t = 0L
            while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun 接下来() = shot("24-todo-next") { TodoBoardShot("next") }
    // 编辑 (#1310): 待办插件的编辑表单, 前置是一串开关 (等着的那条已打开)
    @Test fun 编辑_选前置() = shot("24-todo-edit-after", EDIT_H) { TodoItemShot("edit") }
}
