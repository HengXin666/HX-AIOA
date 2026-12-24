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

// 每日柱状图 (#1259, H9 第三块): 走势卡改由服务端出, 挂 overview.card (GitHub 页原位置画本插件的挂载); 样例是 server/test/github-daily-view.test.ts 出的真界面
// 三态 (有动静 / 只有提交且在补历史 / 没授权) 并排, 手机宽, 外框同 PluginSlotBlocks 的 KitBlock, 亮暗各一张
private const val PHONE = 412
private const val SHOT_W = PHONE * 3 + 32
private const val SHOT_H = 1500
private const val TAG = "ghd"
private const val OUT = "build/outputs/roborazzi/ghd"
private val FX = JSONObject(File("../../../protocol/fixtures/plugin-view/github-daily.json").readText())
private val STATES = listOf("data", "only", "off")

private object GhdNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = "12-24"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class PluginViewGhDailyTest {
    @Test fun ghdDark() = shot(true)
    @Test fun ghdLight() = shot(false)

    private fun shot(dark: Boolean) = runDesktopComposeUiTest(SHOT_W, SHOT_H) {
        val views = STATES.map { PvJson.view(FX.getJSONObject(it)) }
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Row(Modifier.testTag(TAG).background(Aioa.colors.background).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        views.forEach { v -> Column(Modifier.width(PHONE.dp).padding(vertical = 16.dp)) { KitBlock("每日柱状图", icon = "activity") { PluginViewBody(v, GhdNoHost) } } }
                    }
                }
            }
        }
        waitForIdle()
        for (t in listOf("14 天提交", "94 次", "5 合入", "近 12 周提交", "正在补更早的记录", "还没同步到")) assertTrue(onAllNodesWithText(t, substring = true).fetchSemanticsNodes().isNotEmpty(), t)
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/ghd-${if (dark) "dark" else "light"}.png")
    }
}
