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

// 单仓库走势 (#1291, H9): GitHub 仓库页的走势改由服务端出, 挂 repo.detail (仓库页画 PluginSlotBlocks); 样例是 server/test/github-repo-view.test.ts 出的真界面
// 三栏 (有动静 / "详细" 展开的双轴合一图 #1300 / 这个仓库还没动静) 并排, 手机宽, 外框同 PluginSlotBlocks 的 KitBlock, 亮暗各一张
private const val PHONE = 412
private const val SHOT_W = PHONE * 3 + 32
private const val SHOT_H = 1300
private const val TAG = "ghr"
private const val OUT = "build/outputs/roborazzi/ghr"
private val FX = JSONObject(File("../../../protocol/fixtures/plugin-view/github-repo.json").readText())

private object GhrNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = "12-24"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class PluginViewGhRepoTest {
    @Test fun ghrDark() = shot(true)
    @Test fun ghrLight() = shot(false)

    private fun shot(dark: Boolean) = runDesktopComposeUiTest(SHOT_W, SHOT_H) {
        // "详细" 默认收起: 第三栏把 14 天页末尾那段里的双轴柱单独画出来; 按类型找 tabs, 头部加了指标卡 (T2 #2528) 后它不再是第 2 个
        val top = FX.getJSONObject("data").getJSONArray("nodes")
        val detail = (0 until top.length()).map { top.getJSONObject(it) }.first { it.optString("t") == "tabs" }.getJSONArray("items").getJSONObject(0).getJSONArray("nodes").let { it.getJSONObject(it.length() - 1) }.getJSONArray("nodes")
        val combo = JSONObject().put("v", 1).put("nodes", detail)
        val views = listOf(PvJson.view(FX.getJSONObject("data")), PvJson.view(combo), PvJson.view(FX.getJSONObject("quiet")))
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Row(Modifier.testTag(TAG).background(Aioa.colors.background).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        views.forEach { v -> Column(Modifier.width(PHONE.dp).padding(vertical = 16.dp)) { KitBlock("我在这个仓库的走势", icon = "activity") { PluginViewBody(v, GhrNoHost) } } }
                    }
                }
            }
        }
        waitForIdle()
        for (t in listOf("14 天提交", "12 周", "看左轴", "还没有提交")) assertTrue(onAllNodesWithText(t, substring = true).fetchSemanticsNodes().isNotEmpty(), t)
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/ghr-${if (dark) "dark" else "light"}.png")
    }
}
