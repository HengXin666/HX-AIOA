package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertTrue
import org.json.JSONObject

// 点子待办 (#1362): 插件详情的外部接入 (plugin.detail) 与共享给我的待办 (space.panel) 改由服务端出, 原来安卓按插件 id 手写;
// 样例是 server/test/todo-ext-view.test.ts 与 todo-shared-view.test.ts 出的真界面; 外部接入三态 + 共享两态并排, 手机宽, 亮暗各一张
private const val PHONE = 412
private const val COLS = 5
private const val SHOT_W = PHONE * COLS + 48
private const val SHOT_H = 1300
private const val TAG = "todo"
private const val OUT = "build/outputs/roborazzi/todo"
private const val FX_DIR = "../../../protocol/fixtures/plugin-view"
private val EXT = JSONObject(File("$FX_DIR/todo-ext.json").readText())
private val SHARED = JSONObject(File("$FX_DIR/todo-shared.json").readText())

private object TodoNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = "12-25 18:00"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class PluginViewTodoTest {
    @Test fun todoDark() = shot(true)
    @Test fun todoLight() = shot(false)

    private fun shot(dark: Boolean) = runDesktopComposeUiTest(SHOT_W, SHOT_H) {
        val views = listOf("none", "made", "keys").map { PvJson.view(EXT.getJSONObject(it)) } + listOf("list", "empty").map { PvJson.view(SHARED.getJSONObject(it)) }
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Row(Modifier.testTag(TAG).background(Aioa.colors.background).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        views.forEach { v -> Column(Modifier.width(PHONE.dp).padding(vertical = 16.dp)) { PluginViewBody(v, TodoNoHost) } }
                    }
                }
            }
        }
        waitForIdle()
        for (t in listOf("新建接入密钥", "复制 MCP 配置", "已发出的密钥", "爱丽丝 · 家务", "洗碗", "还没有人把待办分区共享给你")) assertTrue(onAllNodesWithText(t, substring = true).fetchSemanticsNodes().isNotEmpty(), t)
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/todo-${if (dark) "dark" else "light"}.png")
    }
}
