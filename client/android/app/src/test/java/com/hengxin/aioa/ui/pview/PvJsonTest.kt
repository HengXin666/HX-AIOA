package com.hengxin.aioa.ui.pview

import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvNode
import org.json.JSONObject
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
}
