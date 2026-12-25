package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import kotlin.test.Test

// 待办精简列表 / 重点卡 / 消息下的待办 / 接下来 (#1311): 都是待办插件的插件界面, 截图画 server/test/todo-list-view.test.ts 出的样例, 走 App 同一个 PluginViewBody; 与 24-todo-board 同目录
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val FX = "../../../protocol/fixtures/plugin-view/todo-list.json"
private const val SHOT_NOW = 1_766_628_000_000L

private object ListNoHost : PvHost {
    override fun now() = SHOT_NOW
    override fun local(ts: Long, fmt: String) = "12-25 10:00"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@Composable
private fun TodoListShot(state: String) {
    val v = remember(state) { PvJson.view(JSONObject(File(FX).readText()).getJSONObject(state)) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp)) { PluginViewBody(v, ListNoHost) }
}

class TodoListShotTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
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

    // 空间面板里的精简列表 (space.panel)
    @Test fun 精简列表() = shot("24-todo-list") { TodoListShot("list") }
    // 总览的重点待办 (overview.card)
    @Test fun 重点待办() = shot("24-todo-focus") { TodoListShot("focus") }
    // 群消息下挂的待办 (chat.message): 两段各带锚点 (消息 seq), 宿主分别画在对应消息下面, 这里整份画出
    @Test fun 消息下的待办() = shot("24-todo-chips") { TodoListShot("chips") }
    // 插件空间的接下来 (带新建与打开看板)
    @Test fun 接下来() = shot("24-todo-flow") { TodoListShot("flow") }
}
