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
    fun idsFollowClaim() {
        val mine = ServerFrame.Msg(5, now, "me", "hi", "abc", mine = true)
        assertEquals("cabc", roomId(mine, emptyMap()))
        assertEquals("local-1", roomId(mine, mapOf("abc" to "local-1")))
        assertEquals("m5", roomId(mine.copy(mine = false), emptyMap()))
        assertEquals(5L, seqOf("m5"))
        assertNull(seqOf("cabc"))
        assertNull(seqOf("local-1"))
    }
}
