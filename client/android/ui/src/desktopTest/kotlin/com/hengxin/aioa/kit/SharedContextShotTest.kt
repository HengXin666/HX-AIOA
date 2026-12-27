package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.groupinfo.ContextBody
import com.hengxin.aioa.ui.groupinfo.ContextDirRowView
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import kotlin.test.Test

// 共享上下文 (#2127) 安卓真画法出图: 渲染 app/src/pages 的 SharedContextView.kt; 数据是接口 GET api/v1/chats/{群}/context 回的 ContextView 原样 JSON
// 环境变量 CONTEXT_VIEW_JSON 指向线上取回的 JSON 时用它 (真数据), 否则用下面这份示意数据; 同 AlbumShotTest 出图参数 (412 dp 宽, 2 倍, 深色, 内置壁纸)
private const val W = 412
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f

private val SAMPLE = """{"room":"规章群","rev":3,"sha":"9f3c2a17","text":"## 不能做 (锁定)\n- 不直推主分支\n\n## 交付标准\n- 效果图标明 真实截图 或 示意\n- PR 链接单独一行\n",
"sections":[{"key":"不能做","title":"不能做 (锁定)","level":"project","rev":1,"locked":true,"blocked":["room"]},{"key":"交付标准","title":"交付标准","level":"room","rev":2,"locked":false,"blocked":[]}],
"layers":[{"level":"project","scope":"project:p","rev":1,"sha":"a","editable":false,"text":""},{"level":"room","scope":"room:规章群","rev":2,"sha":"b","editable":true,"text":"## 交付标准\n- 效果图标明 真实截图 或 示意\n- PR 链接单独一行\n"}],
"history":[{"level":"room","scope":"room:规章群","rev":2,"sha":"b","by":{"id":"u1","name":"示意成员"},"reason":"交付要带 PR 链接","added":1,"removed":0,"at":1767000000000}],
"last":{"level":"room","scope":"room:规章群","rev":2,"sha":"b","by":{"id":"u1","name":"示意成员"},"reason":"交付要带 PR 链接","added":1,"removed":0,"at":1767000000000,"lines":{"added":["- PR 链接单独一行"],"removed":[]}},
"impact":{"agents":3,"acked":2,"behind":1},
"acks":[{"who":"ctx:a","name":"示意 Agent A","rev":3,"sha":"9f3c2a17","mode":"delta","at":1767000300000,"current":true},{"who":"ctx:b","name":"示意 Agent B","rev":2,"sha":"x","mode":"full","at":1766990000000,"current":false}]}"""

private fun view(): JSONObject = JSONObject(System.getenv("CONTEXT_VIEW_JSON")?.let { File(it).readText() } ?: SAMPLE)

class SharedContextShotTest {
    private fun shot(name: String, h: Int, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-dark.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    private val room get() = System.getenv("CONTEXT_ROOM_TITLE") ?: "规章群"

    @Test fun 群文件置顶() = shot("48-context-dir", 420) { KitPage("群文件", onBack = {}, subtitle = room) { Column { ContextDirRowView(view()) {} } } }
    @Test fun 子页() = shot("48-context-page", (System.getenv("CONTEXT_SHOT_H") ?: "2200").toInt()) { KitPage("共享上下文", onBack = {}, subtitle = room) { Column { ContextBody(view()) { _, _, _ -> } } } }
}
