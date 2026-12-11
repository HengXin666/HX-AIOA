package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import java.text.SimpleDateFormat
import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.json.JSONObject

// 插件界面 1.3 (#612): Agent 节点; 样例与服务端单测, Web render.check 同一份 (protocol/fixtures/plugin-view/agents.json)
private val FX = JSONObject(File("../../../protocol/fixtures/plugin-view/agents.json").readText())
private val NOW = FX.getLong("now")
private val VIEW = PvJson.view(FX.getJSONObject("view"))
private const val PHONE = 412
private const val SHOT_H = 2000
private const val OUT = "build/outputs/roborazzi/compare"

private class AgentFxHost : PvHost {
    val acted = mutableListOf<String>()
    private val clock = SimpleDateFormat("HH:mm:ss").apply { timeZone = TimeZone.getTimeZone("Asia/Shanghai") }
    override fun now() = NOW
    override fun local(ts: Long, fmt: String): String = clock.format(ts)
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) {
        acted += action.call
        done(true)
    }
    override fun open(url: String) {}
}

@OptIn(ExperimentalTestApi::class)
class PluginViewAgentTest {
    @Test
    fun parseAndFmt() {
        assertEquals(listOf("在做", "等待", "空闲", "已结束"), PvFmt.CARD_STATE.values.map { it.first })
        assertEquals("3 分 5 秒", PvFmt.time(PvTime(NOW - 185_000, PV_SPAN), NOW) { _, _ -> "" })
        assertEquals("删除令牌 a?" to "不能恢复。", PvFmt.confirmParts("删除令牌 a? 不能恢复。", "删除"))
        assertEquals("删除" to "会断开", PvFmt.confirmParts("会断开", "删除"))
        val types = VIEW.nodes.map { it::class.simpleName }
        assertEquals(listOf("Attention", "Digest", "Group", "Group", "Section"), types)
        val cards = (VIEW.nodes[2] as PvNode.Group).nodes.single() as PvNode.Cards
        assertEquals(PvPlan(3, 8, "安卓模型/JSON/Kit 件/映射"), cards.items[0].plan)
        assertTrue(cards.items[0].detail.first() is PvNode.Rail)
        val rows = ((VIEW.nodes[4] as PvNode.Section).nodes.single() as PvNode.Rows).rows
        assertTrue(rows.all { it.pin })
    }

    @Test
    fun renderAndAct() = runDesktopComposeUiTest(PHONE, 3200) {
        val host = AgentFxHost()
        setContent { AioaTheme(Appearance(dark = false)) { PluginViewBody(VIEW, host) } }
        for (t in listOf("需要你看", "提交检查未过", "已 12 分 0 秒", "自上次查看以来", "1 次失败", "来自 2 个 Agent", "HX-AIOA", "2 个 Agent", "home 库", "在做", "等待", "已结束", "新 2 检查点 · 3 改动", "第 4 步 安卓模型/JSON/Kit 件/映射", "3/8", "impl", "已跑 30 秒", "已解决", "原始操作流", "计划已全部完成", "连接提示")) {
            onAllNodesWithText(t, substring = true).fetchSemanticsNodes().let { assertTrue(it.isNotEmpty(), "渲染出 $t") }
        }
        // 时间线与文件片收在 原始操作流 里
        onNodeWithText("还有 4 条", substring = true).assertDoesNotExist()
        onNodeWithText("原始操作流").performClick()
        onNodeWithText("还有 4 条").assertExists()
        onNodeWithText("+4").assertExists()
        onNodeWithText("全部标为已看").performClick()
        assertEquals(listOf("seenAll"), host.acted)
        // 行尾常显的删除不用点开, 先弹确认框, 取消不执行
        onAllNodesWithText("删除")[0].performClick()
        onNodeWithText("删除令牌 oa_2?").assertExists()
        onNodeWithText("用它连着的 Agent 会断开, 不能恢复。").assertExists()
        onNodeWithText("取消").performClick()
        assertEquals(listOf("seenAll"), host.acted)
    }

    private fun shot(name: String, dark: Boolean, open: Boolean) = runDesktopComposeUiTest(PHONE, SHOT_H) {
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Box(Modifier.fillMaxSize().background(Aioa.colors.background).verticalScroll(rememberScrollState()).padding(16.dp)) { PluginViewBody(VIEW, AgentFxHost()) }
            }
        }
        if (open) onNodeWithText("原始操作流").performClick()
        onRoot().captureRoboImage("$OUT/agents-$name.png")
    }

    @Test fun light() = shot("light", dark = false, open = false)
    @Test fun dark() = shot("dark", dark = true, open = true)
}
