package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// 自助接入分组 (#877, 切点 ui.chat.agents.group): 与协议 agentGroups (server/test/ctx-register.test.ts) / Web agent-list.check.ts 同样的顺序与组头
class AgentGroupsTest {
    private fun g(p: String, purpose: String = "写", account: String = "a") = CtxAgentGroup(p, purpose, account)

    @Test
    fun 未分组收进最后一组() {
        val items = listOf(1 to g("A"), 2 to null, 3 to g("B", "评审", AgentGroups.NONE), 4 to g("A"), 5 to g("A", "测"))
        val r = AgentGroups.of(items) { it.second }
        assertEquals(listOf("A · 写 (2)", "B (1)", "A · 测 (1)", "未分组 (1)"), r.groups.map { it.head })
        assertEquals(listOf("a", "评审", "a", ""), r.groups.map { it.more })
        assertEquals(listOf(listOf(1, 4), listOf(3), listOf(5), listOf(2)), r.groups.map { b -> b.items.map { it.first } })
        assertEquals(emptyList(), r.rest)
    }

    @Test
    fun 列表外另画的计进未分组() {
        val r = AgentGroups.of(listOf(1 to g("A")), outside = 2) { it.second }
        assertEquals("未分组 (2)", r.groups.last().head)
        assertEquals(true, r.groups.last().rest)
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
