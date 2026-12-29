package com.hengxin.aioa.ui.pview

import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvNode
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame

// 动作乐观补丁 (#2351 u4, 同 Web 语义): 按 key 先套, 回包为准, 失败退回, 期间被换过就交给重取
class PvOptimisticTest {
    private val raw = """{"v":1,"nodes":[{"t":"text","key":"ep","text":"看过 3 话"},
      {"t":"actions","items":[{"call":"watch","label":"看完第 4 话","optimistic":[{"key":"ep","node":{"t":"text","key":"ep","text":"看过 4 话"}}]}]}]}"""

    private fun cur() = PvJson.view(JSONObject(raw))
    private fun watch(v: com.hengxin.aioa.kit.PluginView) = (v.nodes[1] as PvNode.Actions).items[0]

    @Test
    fun 解码带上补丁() {
        assertNotNull(watch(cur()).optimistic, "PvJson 把 optimistic 原文带进 PvAction")
    }

    @Test
    fun 点下先套失败退回() {
        val v = cur()
        val o = optimisticStart(v, watch(v))!!
        assertEquals("看过 4 话", (o.shown.nodes[0] as PvNode.Text).text, "点下先套乐观补丁")
        assertSame(v, optimisticUndo(o.shown, o), "失败退回原样")
        assertNull(optimisticUndo(cur(), o), "期间界面被换过: 不退回旧的, 交给重取")
    }

    @Test
    fun 不套的情况() {
        val v = cur()
        assertNull(optimisticStart(v, PvAction("watch", "x")), "没写 optimistic 照旧等回包")
        assertNull(optimisticStart(v, PvAction("watch", "x", optimistic = """[{"key":"nope","node":null}]""")), "key 对不上不套")
        assertNull(optimisticStart(null, watch(v)), "还没界面不套")
        assertNull(optimisticStart(v, PvAction("watch", "x", optimistic = "[]")), "空补丁不套")
    }
}
