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

// 提交热力 (#1196, H9 第四块): 热力卡改由服务端出, 并进每日动态卡 (overview.card, GitHub 页画本插件的挂载); 样例是 server/test/github-heat-view.test.ts 出的真界面
// 三态 (有提交 / 走势全空只剩热力且在补历史 / 没授权) 并排, 手机宽, 外框同 PluginSlotBlocks 的 KitBlock, 亮暗各一张
private const val PHONE = 412
private const val SHOT_W = PHONE * 3 + 32
private const val SHOT_H = 1300
private const val TAG = "ghh"
private const val OUT = "build/outputs/roborazzi/ghh"
private val FX = JSONObject(File("../../../protocol/fixtures/plugin-view/github-heat.json").readText())
private val STATES = listOf("data", "filling", "off")

private object GhhNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = "12-24"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class PluginViewGhHeatTest {
    @Test fun ghhDark() = shot(true)
    @Test fun ghhLight() = shot(false)

    private fun shot(dark: Boolean) = runDesktopComposeUiTest(SHOT_W, SHOT_H) {
        val views = STATES.map { PvJson.view(FX.getJSONObject(it)) }
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Row(Modifier.testTag(TAG).background(Aioa.colors.background).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        views.forEach { v -> Column(Modifier.width(PHONE.dp).padding(vertical = 16.dp)) { KitBlock("每日动态", icon = "activity") { PluginViewBody(v, GhhNoHost) } } }
                    }
                }
            }
        }
        waitForIdle()
        for (t in listOf("14 天提交", "提交热力", "连续 3 天", "历史已补全", "正在补全部历史", "授权")) assertTrue(onAllNodesWithText(t, substring = true).fetchSemanticsNodes().isNotEmpty(), t)
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/ghh-${if (dark) "dark" else "light"}.png")
    }
}
