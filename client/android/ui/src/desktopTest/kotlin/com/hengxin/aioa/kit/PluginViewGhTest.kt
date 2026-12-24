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

// GitHub 授权 (#1237, H9 第一块): 界面改由服务端出, 挂插件详情 plugin.detail; 样例是 server/test/gh-view.test.ts 出的真界面
// 三态 (没授权 / 拿到授权码 / 已授权) 并排, 手机宽, 亮暗各一张
private const val PHONE = 412
private const val SHOT_W = PHONE * 3 + 32
private const val SHOT_H = 1500
private const val TAG = "gh"
private const val OUT = "build/outputs/roborazzi/gh"
private val FX = JSONObject(File("../../../protocol/fixtures/plugin-view/gh-auth.json").readText())
private val STATES = listOf("none", "device", "authed")

private object GhNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = "12-24"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class PluginViewGhTest {
    @Test fun ghDark() = shot(true)
    @Test fun ghLight() = shot(false)

    private fun shot(dark: Boolean) = runDesktopComposeUiTest(SHOT_W, SHOT_H) {
        val views = STATES.map { PvJson.view(FX.getJSONObject(it)) }
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Row(Modifier.testTag(TAG).background(Aioa.colors.background).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        views.forEach { v -> Column(Modifier.width(PHONE.dp).padding(vertical = 16.dp)) { PluginViewBody(v, GhNoHost) } }
                    }
                }
            }
        }
        waitForIdle()
        for (t in listOf("获取授权码", "我已授权", "保存令牌", "HengXin666/HX-AIOA", "撤销授权")) assertTrue(onAllNodesWithText(t, substring = true).fetchSemanticsNodes().isNotEmpty(), t)
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/gh-${if (dark) "dark" else "light"}.png")
    }
}
