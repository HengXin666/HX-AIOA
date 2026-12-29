package com.hengxin.aioa.ui.pview

import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvNode
import com.hengxin.aioa.kit.PvRowCover
import com.hengxin.aioa.kit.PvStars
import com.hengxin.aioa.kit.PV_COVER_ROUND
import com.hengxin.aioa.kit.PV_LAYOUT_RAIL
import com.hengxin.aioa.kit.PV_LAYOUT_ROWS
import com.hengxin.aioa.kit.PV_STARS_MAX
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 插件界面 JSON (#209) 转成共享组件库模型: 各节点字段都带上, 认不出的节点跳过
class PvJsonTest {
    private val raw = """
    {"v":1,"title":"看板","refresh":{"data":true,"everySec":30},"nodes":[
      {"t":"banner","tone":"warning","text":"限流","action":{"call":"retry","label":"重试"}},
      {"t":"kv","items":[{"label":"恢复","time":{"at":5,"fmt":"in"}}]},
      {"t":"progress","i":2,"n":5,"live":true},
      {"t":"form","id":"login","auto":true,"fields":[{"name":"every","label":"间隔","type":"select","value":"3","options":[{"value":"3","label":"3 小时"}]}],"actions":[{"call":"every","label":"保存"}]},
      {"t":"tree","nodes":[{"id":"gpu","title":"显卡","open":false,"summary":[{"label":"最低","value":"¥1"}],"children":[{"id":"r50","title":"RTX 50","rows":[
        {"id":"a","title":"5090","value":"¥1","spark":[3,2],"time":{"at":1,"fmt":"ago","label":"更新于 "},"links":[{"label":"京东","url":"https://x"}],
         "toggle":{"on":true,"action":{"call":"on","label":"启用","args":{"id":"a"}}},"actions":[{"call":"del","label":"删除","confirm":"确定?","tone":"danger"}]}]}]}]},
      {"t":"html","html":"<b>"}
    ]}
    """.trimIndent()

    @Test
    fun parse() {
        val v = PvJson.view(JSONObject(raw))
        assertEquals("看板", v.title)
        assertTrue(v.refreshData)
        assertEquals(30, v.everySec)
        assertEquals(5, v.nodes.size, "未知节点跳过")
        assertEquals("retry", (v.nodes[0] as PvNode.Banner).action?.call)
        assertEquals("in", (v.nodes[1] as PvNode.Kv).items[0].time?.fmt)
        val form = v.nodes[3] as PvNode.Form
        assertTrue(form.auto)
        assertEquals("3 小时", form.fields[0].options[0].label)
        val tree = (v.nodes[4] as PvNode.Tree).nodes[0]
        assertEquals(false, tree.open)
        val row = tree.children[0].rows[0]
        assertEquals(listOf(3f, 2f), row.spark)
        assertEquals("更新于 ", row.time?.label)
        assertEquals(mapOf<String, Any>("id" to "a"), row.toggle?.action?.args)
        assertEquals("确定?", row.actions[0].confirm)
    }

    @Test
    fun actBody() {
        val b = PvJson.actBody(PvAction("del", "删除", mapOf("id" to "a")), mapOf("on" to true))
        assertEquals("del", b.getString("call"))
        assertEquals("a", b.getJSONObject("args").getString("id"))
        assertTrue(b.getJSONObject("form").getBoolean("on"))
    }

    // 1.1 (#214): 行的 facts, tabs 节点; 插槽批量接口的挂载按 order 排, 取失败的带 error
    @Test
    fun v11AndSlot() {
        val v = PvJson.view(JSONObject("""{"v":1,"nodes":[{"t":"tabs","items":[{"id":"all","title":"全部","badge":"2","nodes":[
          {"t":"list","rows":[{"id":"a","title":"5090","facts":[{"label":"史低","value":"¥1"}]}]}]},{"id":"set","title":"设置","nodes":[]}]}]}"""))
        val tabs = v.nodes[0] as PvNode.Tabs
        assertEquals(listOf("all", "set"), tabs.items.map { it.id })
        assertEquals("2", tabs.items[0].badge)
        assertEquals("史低", (tabs.items[0].nodes[0] as PvNode.Rows).rows[0].facts[0].label)
        val items = SlotJson.items(JSONObject("""{"slot":"app.page","items":[
          {"id":"p.b","slot":"app.page","view":"p.v","title":"乙","order":2,"plugin":"p","error":"超时"},
          {"id":"p.a","slot":"app.page","view":"p.v","title":"甲","icon":"tag","order":1,"plugin":"p","view$":{"v":1,"nodes":[{"t":"empty","text":"空"}]}}]}"""))
        assertEquals(listOf("甲", "乙"), items.map { it.title })
        assertEquals("tag", items[0].icon)
        assertTrue(items[0].seed?.nodes?.single() is PvNode.Empty)
        assertEquals("超时", items[1].error)
        assertEquals(mapOf("slot" to "host.detail", "ctx" to "{\"host\":\"h1\"}"), slotQuery("host.detail", mapOf("host" to "h1")))
    }

    // 海报的 quick (#1069): 全宽快捷按钮的动作单独解析, 不混进 action; 没写就是 null
    @Test
    fun posterQuick() {
        val v = PvJson.view(JSONObject("""{"v":1,"nodes":[{"t":"posters","items":[
          {"id":"a","title":"芙莉莲","action":{"call":"open","label":"打开"},"quick":{"call":"watched","label":"看完第 5 集","args":{"ep":5},"confirm":"确定?"}},
          {"id":"b","title":"艾莉"}]}]}"""))
        val items = (v.nodes[0] as PvNode.Posters).items
        assertEquals("open", items[0].action?.call)
        assertEquals("watched", items[0].quick?.call)
        assertEquals("看完第 5 集", items[0].quick?.label)
        assertEquals(mapOf<String, Any>("ep" to 5), items[0].quick?.args)
        assertEquals("确定?", items[0].quick?.confirm)
        assertEquals(null, items[1].quick)
    }

    // 局部替换 (ViewReply.patch): 同 key 的节点原地换掉, null 删掉, 别的不动; 找不到 key 回 null 让宿主重取
    @Test
    fun patch() {
        val raw = JSONObject("""{"v":1,"nodes":[{"t":"section","title":"在看","nodes":[
          {"t":"posters","key":"w","items":[{"id":"a","title":"芙莉莲","quick":{"call":"watched","label":"看完第 5 集","pending":"标记中"},
            "menu":[{"call":"status","label":"搁置","args":{"to":"hold"}}]}]}]},{"t":"text","key":"tip","text":"提示"}]}""")
        val v = PvJson.view(raw)
        assertTrue(v.src === raw)
        val p = ((v.nodes[0] as PvNode.Section).nodes[0] as PvNode.Posters).items[0]
        assertEquals("标记中", p.quick?.pending)
        assertEquals("status", p.menu.single().call)
        val ops = JSONArray("""[{"key":"w","node":{"t":"posters","key":"w","items":[]}},{"key":"tip","node":null}]""")
        val out = PvJson.view(PvJson.patch(raw, ops)!!)
        assertEquals(1, out.nodes.size)
        assertTrue(((out.nodes[0] as PvNode.Section).nodes[0] as PvNode.Posters).items.isEmpty())
        assertEquals(2, raw.getJSONArray("nodes").length(), "原 JSON 不动")
        assertEquals(null, PvJson.patch(raw, JSONArray("""[{"key":"nope","node":null}]""")))
    }

    // #2351 富节点: 与 Web, 服务端共读 protocol/fixtures/plugin-view/media.json; 新字段都解出来, 旧端降级那份照旧能解
    @Test
    fun media() {
        val fx = JSONObject(File("../../../protocol/fixtures/plugin-view/media.json").readText())
        val v = PvJson.view(fx.getJSONObject("view"))
        val hero = v.nodes[0] as PvNode.Hero
        assertEquals("2023 年 10 月", hero.sub)
        assertEquals(8.9f, hero.rating?.score)
        assertEquals(8, hero.rating?.mine)
        assertEquals("已完结", hero.badges.single().text)
        assertTrue((v.nodes[1] as PvNode.Actions).block)
        val sheet = v.nodes[2] as PvNode.Sheet
        assertEquals("list-checks", sheet.icon)
        assertTrue(sheet.nodes.single() is PvNode.Grid)
        val chips = v.nodes[3] as PvNode.Chips
        assertEquals(listOf("奇幻", "冒险", "治愈"), chips.items)
        assertEquals(518, chips.chips[0].count)
        assertEquals("tag", chips.chips[1].action?.call)
        assertEquals(PV_LAYOUT_RAIL, ((v.nodes[4] as PvNode.Section).nodes[0] as PvNode.Posters).layout)
        val rows = (v.nodes[5] as PvNode.Section).nodes[0] as PvNode.Posters
        assertEquals(PV_LAYOUT_ROWS, rows.layout)
        assertEquals("选集", rows.items[0].aux?.label)
        val review = (v.nodes[6] as PvNode.Section).nodes
        assertEquals(1796, (review[0] as PvNode.Rating).body.count)
        val row = (review[1] as PvNode.Rows).rows[0]
        assertEquals(PvRowCover("https://lain.bgm.tv/r/400/pic/cover/l/13/c5/400602_ZI8Y9.jpg", PV_COVER_ROUND), row.cover)
        assertEquals(PvStars(9f, PV_STARS_MAX), row.stars)
        val old = PvJson.view(fx.getJSONObject("legacy"))
        assertEquals(v.nodes.size, old.nodes.size, "降级只换节点, 不增不减")
        assertTrue(old.nodes[0] is PvNode.Section && old.nodes[2] is PvNode.Section)
        assertEquals("vf", PvFeats.query.first)
        assertTrue(PvFeats.with(emptyMap()).getValue("vf").split(",").containsAll(listOf("hero", "rating", "sheet")))
    }
}
