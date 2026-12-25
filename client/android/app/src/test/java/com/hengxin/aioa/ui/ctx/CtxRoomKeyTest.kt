package com.hengxin.aioa.ui.ctx

import com.hengxin.aioa.proto.CtxGrantTarget
import com.hengxin.aioa.ui.agents.SkillReport
import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.ChatMeta
import com.hengxin.aioa.ui.chat.ROLE_MEMBER
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals

/** 与 protocol ctxRoomKey 同一套: 定时巡群记账不让群页重读在读名单 (#1471)。 */
class CtxRoomKeyTest {
    private val agent = ChatAgent("k1", "早报", emptyList(), 0, null, null, false, sourceId = "agent:s1")
    private fun meta(agents: List<ChatAgent> = listOf(agent), role: String? = ROLE_OWNER, updated: Long = 1) =
        ChatMeta("g", "群", null, false, 0, null, agents, updated, role = role, members = 2)

    @Test
    fun 记账字段不改键() {
        val base = CtxRoomKey.of(meta())
        val busy = agent.copy(active = 9, handled = 7, handledSet = listOf(8), lastRun = 9, joined = 9, skills = SkillReport(1, mapOf("a" to "1")))
        assertEquals(base, CtxRoomKey.of(meta(listOf(busy), updated = 99)))
    }

    @Test
    fun 名字_开关_加Agent_接网关对话改键() {
        val base = CtxRoomKey.of(meta())
        assertNotEquals(base, CtxRoomKey.of(meta(listOf(agent.copy(name = "晚报")))))
        assertNotEquals(base, CtxRoomKey.of(meta().copy(ctx = false)))
        assertNotEquals(base, CtxRoomKey.of(meta().copy(scopeRead = false)))
        assertNotEquals(base, CtxRoomKey.of(meta(listOf(agent, agent.copy(keyId = "k2", name = "周报")))))
        assertNotEquals(base, CtxRoomKey.of(meta(listOf(agent.copy(target = CtxGrantTarget("gw", "a1", "acc", "p1"))))))
    }

    @Test
    fun 成员视图没有名单_按资料更新重读() {
        assertNotEquals(CtxRoomKey.of(meta(emptyList(), ROLE_MEMBER, 1)), CtxRoomKey.of(meta(emptyList(), ROLE_MEMBER, 2)))
    }
}
