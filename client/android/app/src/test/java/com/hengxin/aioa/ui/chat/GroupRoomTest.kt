package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.ServerFrame
import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 群聊接 ChatRoom 的纯运算 (#230): 分隔行文字, 消息 id 与认领。 */
class GroupRoomTest {
    private val utc = TimeZone.getTimeZone("UTC")
    // 2025-12-02 18:26:40 UTC
    private val now = 1_764_700_000_000L
    private val day = 86_400_000L

    @Test
    fun dividerByDayAndGap() {
        assertEquals("18:26", dividerOf(now, null, now, utc))
        assertEquals("", dividerOf(now, now - 60_000, now, utc))
        assertEquals("18:26", dividerOf(now, now - 6 * 60_000, now, utc))
        assertEquals("昨天 18:26", dividerOf(now - day, null, now, utc))
        assertEquals("11月22日 18:26", dividerOf(now - 10 * day, now - 11 * day, now, utc))
        assertEquals("2024年11月27日 18:26", dividerOf(now - 370 * day, null, now, utc))
    }

    @Test
    fun stillDividesOnHalfHourOrNewDay() {
        assertEquals("", dividerOf(now, null, now, utc, still = true))
        assertEquals("", dividerOf(now, now - 6 * 60_000, now, utc, still = true))
        assertEquals("18:26", dividerOf(now, now - 30 * 60_000, now, utc, still = true))
        assertEquals("昨天 18:26", dividerOf(now - day, null, now, utc, still = true))
        assertEquals("18:26", dividerOf(now, now - day, now, utc, still = true))
    }

    @Test
    fun idsFollowClaim() {
        val mine = ServerFrame.Msg(5, now, "me", "hi", "abc", mine = true)
        assertEquals("cabc", roomId(mine, emptyMap()))
        assertEquals("local-1", roomId(mine, mapOf("abc" to "local-1")))
        assertEquals("m5", roomId(mine.copy(mine = false), emptyMap()))
        assertEquals(5L, seqOf("m5"))
        assertNull(seqOf("cabc"))
        assertNull(seqOf("local-1"))
    }

    // #34479 截图 "4 人 · 0 个云 Agent": 子号的群资料没有 agents (服务端 memberView 去掉), 外接令牌接入的 Agent 也不在里面; 页头要按在读名单数
    @Test
    fun headerCountsAgentsInRoom() {
        val member = ChatMeta("100008", "需求开发总群", null, false, 0, null, emptyList(), 0, role = "member", members = 4)
        val by = com.hengxin.aioa.proto.CtxIssuer("u1", "Heng_Xin")
        val room = com.hengxin.aioa.proto.CtxRoomBots(
            listOf(
                com.hengxin.aioa.proto.CtxChatBot("ctx:a", "NekoPM总监", by, true, com.hengxin.aioa.proto.AgentKind.CLOUD_USER, mode = "bridge"),
                com.hengxin.aioa.proto.CtxChatBot("ctx:b", "小明的 Codex", by, true, com.hengxin.aioa.proto.AgentKind.LOCAL),
                com.hengxin.aioa.proto.CtxChatBot("ctx:c", "还没接入", by, false, com.hengxin.aioa.proto.AgentKind.LOCAL, joined = false),
            ),
            com.hengxin.aioa.proto.AgentFeatured.DEFAULT,
            polls = listOf(com.hengxin.aioa.proto.CtxPollAgent("4B-Muse之王", "agent:p1")),
        )
        assertEquals("4 人 · 3 个 Agent", roomSub(member, true, null, roomAgentCount(room, member)))
        // 在读名单还没取到: 退回群资料, 子号是 0
        assertEquals("4 人 · 0 个 Agent", roomSub(member, true, null, roomAgentCount(null, member)))
    }
}
