package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 无损替换 (#2153): 七步进度, 两份清单与宽限说法; 与 Web AgentReplace 同一份协议
class AgentReplaceTest {
    private val sample = JSONObject(
        """
        {"phase":"grace","step":6,"at":1766000000000,"deadline":1766000600000,"shadow":"ctx_shadow","wait":"turn",
         "from":{"target":{"gateway":"gw","agentId":"a1","accountId":"acc1","projectId":"p1"},"product":"hark","sessions":{"1001":{"accountId":"acc1","projectId":"p1"}},"anchor":"p1","inits":["p1"]},
         "to":{"target":{"gateway":"gw","agentId":"b2","accountId":"acc2"},"product":"hark"},
         "switched":1766000000000}
        """.trimIndent(),
    )

    @Test
    fun 读出替换进度与两侧() {
        val r = AgentReplaces.parse(sample)!!
        assertEquals(ReplacePhase.GRACE, r.phase)
        assertEquals(6, r.step)
        assertEquals(ReplaceWait.TURN, r.wait)
        assertEquals("ctx_shadow", r.shadow)
        assertEquals("a1", r.from.target.agentId)
        assertEquals("b2", r.to.target.agentId)
        assertEquals("p1", r.from.sessions["1001"]?.projectId)
        assertEquals(listOf("p1"), r.from.inits)
        assertEquals(1766000000000L, r.switched)
        assertTrue(AgentReplaces.live(r))
    }

    @Test
    fun 缺字段当没有_旧卡不冒充() {
        assertNull(AgentReplaces.parse(null))
        assertNull(AgentReplaces.parse(JSONObject("""{"phase":"joining"}""")))
        assertNull(AgentReplaces.parse(JSONObject("""{"phase":"nope","shadow":"s","from":{},"to":{}}""")))
        assertFalse(AgentReplaces.live(null))
        assertFalse(AgentReplaces.live(AgentReplaces.parse(sample)!!.copy(phase = ReplacePhase.DONE)))
    }

    @Test
    fun 两份清单与宽限说法() {
        assertEquals("保留 (替换前后不变)", AgentReplaces.KEEP_TITLE)
        assertTrue(AgentReplaces.KEEP.first().contains("名字与头像"))
        assertEquals("上游: Hark · 恒心的 Hark → Hark · 备用号", AgentReplaces.changes("Hark · 恒心的 Hark", "Hark · 备用号").first())
        assertTrue(AgentReplaces.changes("a", "b").last().contains("宽限 10 分钟后吊销"))
        assertEquals("已切换; 1 分钟内可撤回", AgentReplaces.graceLeft(60_000, 1))
        assertEquals("已切换; 0 分钟内可撤回", AgentReplaces.graceLeft(1, 60_000))
        assertEquals("替换中 · 第 4/7 步 等新的报到", AgentReplaces.stepText(4))
        assertEquals("替换中 · 第 7/7 步 收尾", AgentReplaces.stepText(7))
    }

    @Test
    fun 请求体只带给了的字段() {
        val start = ReplaceReq("start", CtxGrantTarget("gw", "b2", "acc2"), "hark", ReplaceWait.NOW).toJson()
        assertEquals("start", start.getString("action"))
        assertEquals("b2", start.getJSONObject("target").getString("agentId"))
        assertEquals("hark", start.getString("product"))
        assertEquals("now", start.getString("wait"))
        val tick = ReplaceReq("tick").toJson()
        assertEquals("tick", tick.getString("action"))
        assertFalse(tick.has("target"))
        assertFalse(tick.has("wait"))
    }
}
