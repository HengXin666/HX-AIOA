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

// 足迹 (#1196, H9): GitHub 页的足迹改由服务端出, 挂 res.detail (GitHub 页画 PluginSlotBlocks); 样例是 server/test/github-footprint-view.test.ts 出的真界面
// 两栏 (有足迹: 新建仓库页 / 都没有) 并排, 手机宽, 外框同 PluginSlotBlocks 的 KitBlock, 亮暗各一张
private const val PHONE = 412
private const val SHOT_W = PHONE * 2 + 24
private const val SHOT_H = 1100
private const val TAG = "ghf"
private const val OUT = "build/outputs/roborazzi/ghf"
private val FX = JSONObject(File("../../../protocol/fixtures/plugin-view/github-footprint.json").readText())

private object GhfNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = "12-20"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class PluginViewGhFootTest {
    @Test fun ghfDark() = shot(true)
    @Test fun ghfLight() = shot(false)

    private fun shot(dark: Boolean) = runDesktopComposeUiTest(SHOT_W, SHOT_H) {
        val views = listOf(PvJson.view(FX.getJSONObject("data")), PvJson.view(FX.getJSONObject("none")))
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Row(Modifier.testTag(TAG).background(Aioa.colors.background).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        views.forEach { v -> Column(Modifier.width(PHONE.dp).padding(vertical = 16.dp)) { KitBlock("足迹", icon = "star") { PluginViewBody(v, GhfNoHost) } } }
                    }
                }
            }
        }
        waitForIdle()
        for (t in listOf("新建仓库", "Star", "fork 自 pingdotgg/t3code", "再显示 4 个", "还没有新建或 star 过仓库")) assertTrue(onAllNodesWithText(t, substring = true).fetchSemanticsNodes().isNotEmpty(), t)
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/ghf-${if (dark) "dark" else "light"}.png")
    }
}
