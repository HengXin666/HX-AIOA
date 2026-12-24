package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.json.JSONArray
import org.json.JSONObject

// 依赖流 (#1104, 关系图排法 #1254 FlowGraphLayout): 排法对照协议样例 protocol/fixtures/flow/layout.json (服务端 flow-layout.test.ts 读同一份);
// 插件界面样例 protocol/fixtures/plugin-view/flow.json 是待办插件服务端出的真界面, 解析, 三项一串依次解锁, 亮暗截图
private const val PHONE = 412
private const val SHOT_H = 1400
private const val TAG = "flow"
private const val OUT = "build/outputs/roborazzi/flow"
private val LAYOUT = JSONObject(File("../../../protocol/fixtures/flow/layout.json").readText())
private val VIEWS = JSONObject(File("../../../protocol/fixtures/plugin-view/flow.json").readText())
// 点子待办插件页 (#1160): 服务端 renderFlow 对照 Heng_Xin 附图的样例数据出的整页 (优先级圈色, 底部快速添加栏)
private val TODO_PAGE = JSONObject(File("../../../protocol/fixtures/plugin-view/todo-page.json").readText())

private object FlowNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = ""
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

private fun JSONArray.objs() = (0 until length()).map { getJSONObject(it) }
private fun JSONArray.strs() = (0 until length()).map { getString(it) }
private fun item(o: JSONObject) = FlowItem(o.getString("id"), o.optString("title", o.getString("id")), o.getString("state"), o.optJSONArray("after")?.strs().orEmpty())
private fun edgesOf(a: JSONArray) = a.objs().map { DepEdge(it.getString("from"), it.getString("to")) }
private fun railOf(o: JSONObject) = FlowRail(o.getInt("cols"), o.getJSONArray("rows").objs().map { r ->
    FlowRailRow(r.getString("id"), r.getInt("col"), r.getJSONArray("segs").objs().map { FlowSeg(it.getString("k"), it.getInt("lane"), it.getBoolean("hot")) })
})
private fun graphOf(o: JSONObject) = DepGraph(
    o.getJSONArray("nodes").objs().map { DepBox(it.getString("id"), it.getInt("layer"), it.getDouble("x"), it.getDouble("y"), it.getDouble("w"), it.getDouble("h")) },
    o.getJSONArray("edges").objs().map { e -> DepPath(e.getString("from"), e.getString("to"), (0 until e.getJSONArray("pts").length()).map { e.getJSONArray("pts").getJSONArray(it).let { p -> p.getDouble(0) to p.getDouble(1) } }) },
    o.getDouble("width"), o.getDouble("height"),
)

/** 一棵界面树里所有依赖流节点, 按出现顺序。 */
private fun flows(nodes: List<PvNode>): List<PvNode.Flow> = nodes.flatMap { n ->
    when (n) {
        is PvNode.Flow -> listOf(n)
        is PvNode.Tabs -> n.items.flatMap { flows(it.nodes) }
        is PvNode.Section -> flows(n.nodes)
        else -> emptyList()
    }
}

@OptIn(ExperimentalTestApi::class)
class PluginViewFlowTest {
    private val demo = PvJson.view(VIEWS.getJSONObject("view"))
    private val abc = VIEWS.getJSONArray("abc").objs().map { PvJson.view(it) }

    @Test
    fun layoutMatchesProtocol() {
        for (c in LAYOUT.getJSONArray("cases").objs()) {
            val name = c.getString("name")
            val items = c.getJSONArray("items").objs().map(::item)
            val edges = FlowLayout.edges(items, false)
            assertEquals(edgesOf(c.getJSONArray("edges")), edges, name)
            assertEquals(edgesOf(c.getJSONArray("ended")), FlowLayout.edges(items, true), name)
            assertEquals(railOf(c.getJSONObject("rail")), FlowLayout.rail(items, edges), name)
            assertEquals(graphOf(c.getJSONObject("desk")), FlowGraphLayout.graph(items, edges, FlowGraphLayout.DESK), name)
            assertEquals(graphOf(c.getJSONObject("phone")), FlowGraphLayout.graph(items, edges, FlowGraphLayout.PHONE), name)
            assertEquals(c.getInt("widest"), FlowGraphLayout.widest(items, edges), name)
            val chain = c.getJSONObject("chain")
            for (t in items) assertEquals(chain.getJSONArray(t.id).strs(), FlowLayout.chain(edges, t.id).sorted(), "$name ${t.id}")
            val lit = c.getJSONObject("lit")
            for (t in items) assertEquals(lit.getJSONArray(t.id).strs(), FlowGraphLayout.lit(edges, t.id).sorted(), "$name lit ${t.id}")
        }
        for (p in LAYOUT.getJSONArray("phoneWidth").objs()) assertEquals(p.getDouble("w"), FlowGraphLayout.phoneWidth(p.getDouble("screen"), p.getInt("n")))
        val all = LAYOUT.getJSONArray("cases").objs().flatMap { c -> c.getJSONArray("items").objs().map(::item) }
        for (c in LAYOUT.getJSONArray("cycles").objs()) {
            val want = if (c.isNull("cycle")) null else c.getJSONArray("cycle").strs()
            assertEquals(want, FlowLayout.cycle(all, c.getString("from"), c.getString("to")), "${c.getString("from")} -> ${c.getString("to")}")
        }
    }

    @Test
    fun parsesTodoView() {
        val tabs = demo.nodes.first() as PvNode.Tabs
        assertEquals(listOf("接下来", "网站改版"), tabs.items.take(2).map { it.title })
        val site = flows(tabs.items[1].nodes).first()
        assertTrue(site.graph)
        assertEquals("done", site.check?.call)
        assertEquals("link", site.link?.call)
        assertTrue(site.unlink?.confirm != null)
        val front = site.items.first { it.title == "写前端页面" }
        assertEquals("wait", front.state)
        assertEquals(1, front.after.size)
        assertTrue(site.items.first { it.title == "出设计稿" }.unlocks > 0)
    }

    // 三项一串 A → B → C: 每完成一项, 下一项从等待变成可做, 出现在 "接下来"
    @Test
    fun chainUnlocksInOrder() {
        val next = abc.map { v -> flows((v.nodes.first() as PvNode.Tabs).items.first().nodes).flatMap { it.items }.filter { it.state == "next" }.map { it.title } }
        assertEquals(listOf(listOf("A 收集需求"), listOf("B 写方案"), listOf("C 实现")), next)
        val all = flows(abc[0].nodes).first { it.graph }.items.associate { it.title to it.state }
        assertEquals(mapOf("A 收集需求" to "next", "B 写方案" to "wait", "C 实现" to "wait"), all)
        assertEquals(setOf("b"), freshlyNext(mapOf("a" to "next", "b" to "wait"), listOf(FlowItem("b", "B", "next"))))
        assertNull(FlowLayout.cycle(flows(abc[0].nodes).first { it.graph }.items, "plugin-todo:x", "plugin-todo:y"))
    }

    // 点状态圈执行 check, 参数补上事项 id
    @Test
    fun checkSendsId() = runDesktopComposeUiTest(PHONE, SHOT_H) {
        val calls = mutableListOf<PvAction>()
        val host = object : PvHost by FlowNoHost {
            override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) { calls += action; done(true) }
        }
        val site = flows(abc[0].nodes).first { it.graph }
        setContent { AioaTheme(Appearance(dark = false)) { Column { PluginViewBody(PluginView(null, listOf(site)), host) } } }
        waitForIdle()
        onAllNodesWithContentDescription("完成: A 收集需求")[0].performClick()
        waitForIdle()
        assertEquals("done", calls.single().call)
        assertEquals(site.items.first { it.title == "A 收集需求" }.id, calls.single().args["id"])
    }

    @Test fun nextLight() = shot("next", false) { (it.nodes.first() as PvNode.Tabs).items[0].nodes }
    @Test fun nextDark() = shot("next", true) { (it.nodes.first() as PvNode.Tabs).items[0].nodes }
    @Test fun listLight() = shot("list", false) { (it.nodes.first() as PvNode.Tabs).items[1].nodes }
    @Test fun listDark() = shot("list", true) { (it.nodes.first() as PvNode.Tabs).items[1].nodes }
    @Test fun graphLight() = shot("graph", false) { v -> listOf(flows((v.nodes.first() as PvNode.Tabs).items[1].nodes).first().copy(show = "graph")) }
    @Test fun graphDark() = shot("graph", true) { v -> listOf(flows((v.nodes.first() as PvNode.Tabs).items[1].nodes).first().copy(show = "graph")) }

    @Test
    fun parsesRingAndQuick() {
        val v = PvJson.view(TODO_PAGE)
        val first = (v.nodes.first() as PvNode.Tabs).items[0].nodes
        assertEquals("danger", flows(first).flatMap { it.rings.entries }.firstOrNull { it.value == "danger" }?.value)
        assertTrue(first.any { it is PvNode.Form && it.quick })
    }

    @Test fun todoPageLight() = page(false)
    @Test fun todoPageDark() = page(true)

    private fun page(dark: Boolean) = runDesktopComposeUiTest(PHONE, SHOT_H) {
        val view = PvJson.view(TODO_PAGE)
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Column(Modifier.width(PHONE.dp).testTag(TAG).background(Aioa.colors.background).padding(16.dp)) {
                        FlowPageHead("接下来") {
                            Chip("新建", false, "plus") {}
                            Chip("看板", false, "maximize-2") {}
                        }
                        PluginViewBody(view, FlowNoHost)
                    }
                }
            }
        }
        waitForIdle()
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/todo-page-${if (dark) "dark" else "light"}.png")
    }

    private fun shot(name: String, dark: Boolean, pick: (PluginView) -> List<PvNode>) = runDesktopComposeUiTest(PHONE, SHOT_H) {
        val view = PluginView(null, pick(demo))
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier) {
                    Column(Modifier.width(PHONE.dp).background(Aioa.colors.background).padding(vertical = 16.dp).testTag(TAG)) { PluginViewBody(view, FlowNoHost) }
                }
            }
        }
        waitForIdle()
        File(OUT).mkdirs()
        onNodeWithTag(TAG).captureRoboImage("$OUT/$name-${if (dark) "dark" else "light"}.png")
    }
}
