package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

private const val NOW = 1_700_000_000_000L
private const val MIN_MS = 60_000L

// 插件界面 (#209) 的通用渲染: 纯逻辑与 Web 的 pview.check.ts 同一组用例, 截图看两种宽度
private class FakeHost : PvHost {
    val acted = mutableListOf<Pair<String, Map<String, Any>?>>()
    override fun now() = NOW
    override fun local(ts: Long, fmt: String) = "L:$fmt"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) {
        acted += action.call to form
        done(true)
    }
    override fun open(url: String) {}
}

private val ROW = PvRow(
    "a", "显卡 5090", subtitle = "京东 · 自营", value = "¥19,999", delta = PvBadge("史低 ¥19,899, 高 ¥100", "muted"), note = "目标 ¥20,000 已到 · 比上次 ↓¥1,000 (4.8%)",
    badges = listOf(PvBadge("到价", "success")), time = PvTime(NOW - MIN_MS - 1000, PV_AGO, "更新于 "),
    spark = listOf(3f, 2f, 1f), links = listOf(PvLink("京东 ¥19,999", "https://item.jd.com/1.html")),
    toggle = PvToggle(true, PvAction("on", "启用")), actions = listOf(PvAction("del", "删除", confirm = "确定删除?", tone = "danger")),
)
private val VIEW = PluginView(
    "慢慢买", listOf(
        PvNode.Banner("暂停到 08:00", "warning", "被限流"),
        PvNode.Section("账号", listOf(PvNode.Kv(listOf(PvCell("今日", "3 / 100"), PvCell("恢复", time = PvTime(NOW + 90_000, PV_IN)))))),
        PvNode.Progress(2, 5, "正在查 甲", live = true),
        PvNode.Stats(listOf(PvCell("监控", "共 5 项"), PvCell("降价", "1 项", tone = "success"))),
        PvNode.Form("login", listOf(PvField("phone", "手机号", "phone", placeholder = "手机号")), listOf(PvAction("send", "发验证码"))),
        PvNode.Tree(listOf(PvTreeNode("gpu", "显卡", listOf(PvCell("组内最低", "¥2,999"), PvCell("共", "3 项")), children = listOf(PvTreeNode("rtx50", "RTX 50", listOf(PvCell("降价", "1 项")), rows = listOf(ROW)))))),
        PvNode.Empty("还没有监控项"),
    ),
)

private val OPEN = VIEW.copy(nodes = VIEW.nodes.map { if (it is PvNode.Tree) it.copy(nodes = it.nodes.map { g -> g.copy(children = g.children.map { ch -> ch.copy(open = true) }) }) else it })

@OptIn(ExperimentalTestApi::class)
class PluginViewTest {
    @Test
    fun fmt() {
        assertEquals("59 秒", PvFmt.span(59_000))
        assertEquals("3 分 5 秒", PvFmt.span(185_000))
        assertEquals("2 小时 10 分", PvFmt.span(7_800_000))
        assertEquals("3 天 4 小时", PvFmt.span(3 * 86_400_000L + 4 * 3_600_000L))
        assertEquals("1 分 5 秒前", PvFmt.time(PvTime(NOW - 65_000, PV_AGO), NOW) { _, _ -> "" })
        assertEquals("随时", PvFmt.time(PvTime(NOW - 1, PV_IN), NOW) { _, _ -> "" })
        assertEquals("L", PvFmt.time(PvTime(NOW, "clock"), NOW) { _, _ -> "L" })
        val tree = listOf(PvTreeNode("gpu", "显卡", children = listOf(PvTreeNode("rtx50", "RTX 50", children = listOf(PvTreeNode("5090", "5090", open = true))))), PvTreeNode("ssd", "固态", open = false))
        assertEquals(setOf("gpu", "5090"), PvFmt.treeOpen(tree))
        val fields = listOf(PvField("phone", "手机号", "phone"), PvField("every", "间隔", PV_SELECT, options = listOf(PvOption("3", "3 小时"))), PvField("on", "启用", PV_SWITCH), PvField("max", "最高价", PV_NUMBER))
        val init = PvFmt.formInit(fields)
        assertEquals(mapOf("phone" to "", "every" to "3", "on" to false, "max" to ""), init)
        assertEquals(mapOf("phone" to "138", "every" to "3", "on" to false, "max" to 12.5), PvFmt.formOut(fields, init + ("phone" to " 138 ") + ("max" to "12.5")))
    }

    @Test
    fun renderAndAct() = runDesktopComposeUiTest(900, 2200) {
        val host = FakeHost()
        setContent { AioaTheme(Appearance(dark = false)) { PluginViewBody(VIEW, host) } }
        for (t in listOf("被限流", "3 / 100", "1 分 30 秒后", "第 2 / 5 项", "共 5 项", "发验证码", "显卡", "组内最低", "¥2,999", "RTX 50")) onNodeWithText(t, substring = true).assertExists()
        onNodeWithText("显卡 5090").assertDoesNotExist()
        onNodeWithText("RTX 50").performClick()
        onNodeWithText("显卡 5090").assertExists()
        // 收起的行只有名称, 次行与值; 操作在点开后
        onNodeWithText("删除").assertDoesNotExist()
        onNodeWithText("显卡 5090").performClick()
        onNodeWithText("删除").performClick()
        onNodeWithText("确定删除?").assertExists()
        onNodeWithText("发验证码").performClick()
        assertEquals("send", host.acted.single().first)
    }

    /** fold 的分区默认只露标题与 summary, 点标题才显示内容。 */
    @Test
    fun foldSection() = runDesktopComposeUiTest(400, 600) {
        val v = PluginView(null, listOf(PvNode.Section("慢慢买账号", listOf(PvNode.Kv(listOf(PvCell("今日", "3 / 100")))), "a1 在用", fold = true)))
        setContent { AioaTheme(Appearance(dark = false)) { PluginViewBody(v, FakeHost()) } }
        onNodeWithText("a1 在用").assertExists()
        onNodeWithText("3 / 100").assertDoesNotExist()
        onNodeWithText("慢慢买账号").performClick()
        onNodeWithText("3 / 100").assertExists()
    }

    @Test
    fun shots() {
        for ((name, w) in listOf("pluginview-phone" to 400, "pluginview-wide" to 1100)) shot(name, w)
    }

    /** 深色手机宽度, 点开一行: 行不再填纯黑底, 走势只在点开后画。 */
    @Test
    fun phoneDarkOpen() = runDesktopComposeUiTest(400, 1600) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                Box(Modifier.fillMaxSize().background(Aioa.colors.surface).verticalScroll(rememberScrollState()).padding(16.dp)) { PluginViewBody(OPEN, FakeHost()) }
            }
        }
        onNodeWithText("京东 ¥19,999").assertDoesNotExist()
        onNodeWithText("显卡 5090").performClick()
        onNodeWithText("京东 ¥19,999").assertExists()
        onRoot().captureRoboImage("build/outputs/roborazzi/pluginview-phone-dark-open.png")
    }

    private fun shot(name: String, width: Int) = runDesktopComposeUiTest(width, 2000) {
        val open = OPEN
        setContent {
            AioaTheme(Appearance(dark = false)) {
                Box(Modifier.fillMaxSize().background(Aioa.colors.surface).verticalScroll(rememberScrollState()).padding(16.dp)) { PluginViewBody(open, FakeHost()) }
            }
        }
        onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }
}
