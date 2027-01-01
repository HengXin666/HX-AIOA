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
import com.hengxin.aioa.ui.pview.PvFeats
import com.hengxin.aioa.ui.pview.PvJson
import com.hengxin.aioa.ui.pview.PvJsonV113
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.json.JSONObject

// 插件界面 1.13 (P3 / A2): 样例与服务端单测, Web v113.check 同一份 (protocol/fixtures/plugin-view/v113.json); 并排对照图出到 compare/v113-*.png
private val FX = JSONObject(File("../../../protocol/fixtures/plugin-view/v113.json").readText())
private val VIEW = PvJson.view(FX.getJSONObject("view"))
private const val NOW = 1_764_633_600_000L
private const val PHONE = 412
private const val TABLET = 900
private const val SHOT_H = 3600
private const val OUT = "build/outputs/roborazzi/compare"

private class V113Host : PvHost {
    val acted = mutableListOf<Pair<String, Map<String, Any>?>>()
    override fun now() = NOW
    override fun local(ts: Long, fmt: String) = "12-02 08:00"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) {
        acted += action.call to form
        done(true)
    }
    override fun open(url: String) {}
}

private fun walk(ns: List<PvNode>): List<PvNode> = ns.flatMap { n ->
    listOf(n) + when (n) {
        is PvNode.Section -> walk(n.nodes)
        is PvNode.Tabs -> walk(n.items.flatMap { it.nodes })
        is PvV113.Columns -> walk(n.nodes)
        else -> emptyList()
    }
}

@OptIn(ExperimentalTestApi::class)
class PluginViewV113Test {
    @Test
    fun parse() {
        val all = walk(VIEW.nodes)
        val kinds = all.filterIsInstance<PvV113>().map { it::class.simpleName }.toSet()
        assertEquals(setOf("Toolbar", "Columns", "Metric", "Meter", "Status", "Badges", "Timeline", "Code", "Steps", "Chart", "Copy", "Kbd", "Segmented", "Avatars", "Md"), kinds)
        val svc = all.filterIsInstance<PvNode.Section>().first { it.title == "服务" }
        assertEquals("server", svc.icon)
        assertEquals(listOf("addSvc"), svc.actions.map { it.call })
        // ask 折成字符串确认: 问句是标题, 后果是说明, 确认键与语气照写
        val clear = svc.menu.first { it.call == "clearSvc" }
        assertEquals("清空全部服务?" to "不能恢复。", PvFmt.confirmParts(clear.confirm!!, clear.label))
        assertEquals("清空", clear.yes)
        val rows = svc.nodes.filterIsInstance<PvNode.Rows>().single().rows
        assertEquals(PvLead.Glyph("globe"), rows[0].lead)
        assertEquals(listOf("⌘", "1"), rows[0].kbd)
        assertEquals(PvLead.Tone("success"), rows[1].lead)
        assertEquals(PvLead.Avatar("u1", "恒心"), rows[2].lead)
        val tab = all.filterIsInstance<PvNode.Tabs>().single().items[0]
        assertEquals("file-text" to "12", tab.icon to tab.count)
        assertTrue(all.filterIsInstance<PvNode.Kv>().any { kv -> kv.layout == "grid" && kv.items.any { it.copy } })
        val empty = all.filterIsInstance<PvNode.Empty>().single()
        assertEquals("addBackup", empty.action?.call)
        val pop = all.filterIsInstance<PvNode.Actions>().flatMap { it.items }.first { it.pop.isNotEmpty() }
        assertEquals(2, pop.pop.size)
    }

    // 安卓报上的 1.13 能力 = 样例的全部标记 (A2f 接上回执 toastx)
    @Test
    fun feats() {
        val feats = FX.getJSONArray("feats").let { a -> (0 until a.length()).map { a.getString(it) } }
        assertEquals(feats, PvFeats.V113)
        assertTrue(PvFeats.ALL.containsAll(PvFeats.V113))
    }

    // 回执 toastx: 语气与撤销动作才走 toast; 只有一句话的不算 1.13 回执 (照旧写在界面上方)
    @Test
    fun toast() {
        val t = PvJsonV113.toast(JSONObject("""{"toast":"已删除","tone":"danger","undo":{"call":"restore","label":"撤销","args":{"id":"b1"}}}"""))!!
        assertEquals(Triple("已删除", true, true), Triple(t.text, t.error, t.rich))
        assertEquals("restore" to mapOf<String, Any>("id" to "b1"), t.undo?.call to t.undo?.args)
        val plain = PvJsonV113.toast(JSONObject("""{"toast":"已保存"}"""))!!
        assertEquals(false to false, plain.rich to plain.error)
        assertEquals(null, PvJsonV113.toast(JSONObject("""{"toast":""}""")))
        assertEquals(false, PvJsonV113.toast(JSONObject("""{"toast":"提醒","tone":"warning"}"""))!!.error)
    }

    // 并排列: 手机竖屏 (412 减边距) 竖排, 平板与横屏宽度放得下才横排 (同 Web KitColumns)
    @Test
    fun columnsFit() {
        assertEquals(listOf(false, true, false, true, false), listOf(kitColumnsFit(2, 380.dp), kitColumnsFit(2, 600.dp), kitColumnsFit(3, 600.dp), kitColumnsFit(3, 900.dp), kitColumnsFit(1, 900.dp)))
    }

    @Test
    fun markdown() {
        val b = mdBlocks("## 说明\n\n主机每 **30 秒** 上报一次。\n\n- 告警走推送\n1. 详情点 [行](https://x)\n```bash\nls\n```")
        assertEquals(listOf(MdKind.Head, MdKind.Para, MdKind.Item, MdKind.Item, MdKind.Code), b.map { it.kind })
        assertEquals("主机每 30 秒 上报一次。", b[1].text)
        assertEquals("详情点 行" to "1.", b[3].text to b[3].mark)
        assertEquals("ls" to "bash", b[4].text to b[4].mark)
    }

    @Test
    fun renderAndAct() = runDesktopComposeUiTest(PHONE, SHOT_H) {
        val host = V113Host()
        setContent { AioaTheme(Appearance(dark = false)) { PluginViewBody(VIEW, host) } }
        for (t in listOf("CPU", "42", "↑ 5%", "近 1 小时均值", "磁盘", "71%", "服务", "3 在线", "全部正常", "nginx", "3 天", "postgres", "运行中", "生产", "告警 1", "日志", "部署完成", "CI", "最近错误", "接入令牌", "搜索", "排序", "值班的人", "说明", "主机每 30 秒上报一次。", "告警走推送", "没有备份: 还没有备份任务", "新建备份")) {
            onAllNodesWithText(t, substring = true).fetchSemanticsNodes().let { assertTrue(it.isNotEmpty(), "渲染出 $t") }
        }
        onNodeWithText("hx_abcdefghijklmnop").assertDoesNotExist()
        onNodeWithText("负载").performClick()
        assertEquals("sort" to mapOf<String, Any>("sort" to "load"), host.acted.last())
        onNodeWithText("新建备份").performClick()
        assertEquals("addBackup", host.acted.last().first)
        onNodeWithText("上线").performClick()
        for (t in listOf("构建", "灰度", "进行中", "回滚预案", "出错", "请求量")) onAllNodesWithText(t, substring = true).fetchSemanticsNodes().let { assertTrue(it.isNotEmpty(), "页签 上线 里有 $t") }
    }

    private fun shot(name: String, dark: Boolean, width: Int = PHONE) = runDesktopComposeUiTest(width, SHOT_H) {
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Box(Modifier.fillMaxSize().background(Aioa.colors.background).verticalScroll(rememberScrollState()).padding(16.dp)) { PluginViewBody(VIEW, V113Host()) }
            }
        }
        onRoot().captureRoboImage("$OUT/v113-$name.png")
    }

    @Test fun light() = shot("light", dark = false)
    @Test fun dark() = shot("dark", dark = true)
    // 平板宽度: columns 横排, 标签页带图标 (A2f, 交 CI screenshots 看 compare/v113-wide.png)
    @Test fun wide() = shot("wide", dark = false, width = TABLET)
}
