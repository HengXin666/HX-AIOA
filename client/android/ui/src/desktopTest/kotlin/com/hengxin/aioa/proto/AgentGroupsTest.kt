package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// 自助接入分组 (#877, 切点 ui.chat.agents.group): 与协议 agentGroups / Web agent-list.check.ts 同样的顺序与组头
class AgentGroupsTest {
    private fun g(p: String) = CtxAgentGroup(p, "写", "a")

    @Test
    fun 按组成块未分组在后() {
        val items = listOf("b1" to g("甲"), "b2" to null, "b3" to g("乙"), "b4" to g("甲"))
        val r = AgentGroups.of(items) { it.second }
        assertEquals(listOf("甲 · 写 · a (2)", "乙 · 写 · a (1)"), r.groups.map { it.head })
        assertEquals(listOf("b1", "b4"), r.groups[0].items.map { it.first })
        assertEquals(listOf("b2"), r.rest.map { it.first })
    }

    @Test
    fun 只有一组不加组头() {
        val r = AgentGroups.of(listOf(1 to g("甲"), 2 to g("甲"))) { it.second }
        assertEquals(emptyList(), r.groups)
        assertEquals(listOf(1, 2), r.rest.map { it.first })
        assertEquals(2, AgentGroups.of(listOf(1, 2)) { null }.rest.size)
    }

    @Test
    fun 解析分组() {
        assertEquals(g("甲"), AgentGroups.parse(JSONObject("""{"project":"甲","purpose":"写","account":"a"}""")))
        assertNull(AgentGroups.parse(JSONObject("""{"project":"甲"}""")))
        assertNull(AgentGroups.parse(null))
    }
}
