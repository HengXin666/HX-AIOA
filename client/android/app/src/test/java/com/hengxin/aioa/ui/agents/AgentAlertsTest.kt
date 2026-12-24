package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.ChatMeta
import kotlin.test.Test
import kotlin.test.assertEquals

private const val MIN = 60_000L
private const val HOUR = 60 * MIN
private const val DAY = 24 * HOUR
private const val NOW = 100 * DAY
private const val CH = "g1"

/** #1149 调查报告第 4 节的示例: 系统会话里 Agent 项改前 4 条 (每个 pending 一条), 改后只剩要本人动手的 1 条。 */
class AgentAlertsTest {
    // 生成了一句话还没发给它: pending, 没用过密钥, 没轮换
    private fun unused(id: String) = ChatAgent(id, id, emptyList(), created = NOW - HOUR, rotated = null, joined = null, pending = true)

    // 刚轮换: 旧密钥报到过, 新密钥还没用过
    private val rotated = ChatAgent("k-rot", "轮换的", listOf(CH), created = NOW - 5 * DAY, rotated = NOW - 10 * MIN, joined = NOW - 4 * DAY, pending = true, active = NOW - 4 * DAY)

    // 改过设置: 已报到且在跑, 指令变了等它下次拉取自己换上
    private val retuned = ChatAgent("k-set", "改过设置的", listOf(CH), created = NOW - 5 * DAY, rotated = null, joined = NOW - DAY, pending = true, active = NOW - HOUR)

    private val metas = listOf(
        ChatMeta(CH, "发布群", null, false, 0, null, listOf(unused("k-a"), unused("k-b"), rotated, retuned), 0),
    )

    @Test
    fun 改前每个pending一条共4条() {
        assertEquals(4, metas.flatMap { it.agents }.count { it.pending })
    }

    @Test
    fun 改后只剩刚轮换那把一条_标题是问题原文_指向那个群的那个Agent() {
        val out = agentAlerts(metas, NOW)
        assertEquals(1, out.size)
        assertEquals("旧密钥已作废, 新密钥还没被用过", out[0].title)
        assertEquals(CH to "k-rot", out[0].channel to out[0].agent.keyId)
        assertEquals("发布群", out[0].group)
    }

    @Test
    fun 正在听的Agent算用过新密钥_不报() {
        assertEquals(0, agentAlerts(metas, NOW) { setOf("k-rot") }.size)
    }

    @Test
    fun 已删除的群不报() {
        assertEquals(0, agentAlerts(metas.map { it.copy(deleted = NOW) }, NOW).size)
    }
}
