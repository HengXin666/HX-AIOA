package com.hengxin.aioa.ui.cloudagent

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 云 Agent 往上翻历史 (CaHistory.kt): 翻页字段, 更早的页接到前面, 去重, 不断档
class CaHistoryTest {
    private fun m(id: String) = CaMessage(id, false, id, emptyList(), 0L)
    private fun ids(l: List<CaMessage>) = l.map { it.id }

    @Test fun oldCloudGivesNoPaging() {
        val p = pageOf(JSONObject("""{"messages":[]}"""), emptyList())
        assertNull(p.hasMore)
        assertFalse(seenLatest(CaOlder(), p).canLoad())
    }

    @Test fun badCursorMeansNoOlder() {
        val p = pageOf(JSONObject("""{"hasMore":true,"nextBefore":"坏/游标"}"""), emptyList())
        assertEquals(false, p.hasMore)
        assertNull(p.nextBefore)
        assertEquals(CaPage(emptyList(), true, "eyJza2lwIjoxMH0"), pageOf(JSONObject("""{"hasMore":true,"nextBefore":"eyJza2lwIjoxMH0"}"""), emptyList()))
    }

    @Test fun pagesPrependDedupeAndStop() {
        val o1 = seenLatest(CaOlder(), CaPage(listOf(m("c")), true, "x1"))
        assertTrue(o1.canLoad())
        assertEquals("x1", o1.next)
        val o2 = addOlder(o1, CaPage(listOf(m("a"), m("b")), true, "x2"))
        assertEquals(listOf("a", "b"), ids(o2.items))
        assertEquals("x2", o2.next)
        // 翻过以后最新一页不改游标
        val o2b = seenLatest(o2, CaPage(listOf(m("c"), m("d")), true, "y"))
        assertEquals("x2", o2b.next)
        assertEquals(listOf("a", "b"), ids(o2b.items))
        // 被新消息挤出最新一页的接进更早的
        val o2c = seenLatest(o2b, CaPage(listOf(m("d"), m("e")), true, "y"))
        assertEquals(listOf("a", "b", "c"), ids(o2c.items))
        val o3 = addOlder(o2, CaPage(listOf(m("z"), m("a")), false, null))
        assertEquals(listOf("z", "a", "b"), ids(o3.items))
        assertEquals(false, o3.more)
        assertFalse(o3.canLoad())
        assertEquals(listOf("z", "a", "b", "c"), ids(withOlder(o3.items, listOf(m("b"), m("c")))))
        assertEquals(listOf("c"), ids(withOlder(emptyList(), listOf(m("c")))))
    }

    @Test fun noOlderNoticeLeadsTheRoom() {
        val me = com.hengxin.aioa.kit.Who("me", "我", com.hengxin.aioa.kit.WhoKind.Me, androidx.compose.ui.graphics.Color.Blue)
        val agent = com.hengxin.aioa.kit.Who("acc", "Hark", com.hengxin.aioa.kit.WhoKind.Agent, androidx.compose.ui.graphics.Color.Red)
        val ca = CaRoom(com.hengxin.aioa.kit.ChatRoomState(me))
        ca.sync(listOf(CaMessage("1", false, "hi", emptyList(), 1L)), null, null, me, agent, 1L)
        assertEquals(listOf("1"), ca.room.messages.map { it.id })
        ca.sync(listOf(CaMessage("0", true, "yo", emptyList(), 1L), CaMessage("1", false, "hi", emptyList(), 1L)), null, null, me, agent, 1L, noOlder = true)
        assertEquals(listOf(NO_OLDER_ID, "0", "1"), ca.room.messages.map { it.id })
        assertTrue(ca.room.messages.first().notice)
        assertEquals(TXT_CA_NO_OLDER, ca.room.messages.first().text)
    }

    private fun at(id: String, t: Long, text: String = id, mine: Boolean = false) = CaMessage(id, mine, text, emptyList(), t)

    @Test fun stalePageKeepsShown() {
        val prev = listOf(at("a", 1), at("b", 2), at("c", 3))
        // 上游还没落库 c: 留着
        assertEquals(listOf("a", "b", "c"), ids(keepShown(prev, listOf(at("a", 1), at("b", 2)))))
        // 落库了 (hark_ 前缀或同正文也算): 不重复
        assertEquals(listOf("a", "b", "x"), ids(keepShown(listOf(at("hark_x", 3)), listOf(at("a", 1), at("b", 2), at("x", 3)))))
        assertEquals(listOf("a", "y"), ids(keepShown(listOf(at("tmp", 9, "好的")), listOf(at("a", 1), at("y", 4, "好的")))))
        // 页里更新的到了, 旧的没在页里就不留
        assertEquals(listOf("d"), ids(keepShown(listOf(at("c", 3)), listOf(at("d", 4)))))
    }

    @Test fun liveStaysUntilListed() {
        val l = listOf(at("u", 1, "问", mine = true), at("a", 2))
        val w = withLive(l, "hark_r", "答")
        assertEquals(listOf("u", "a", "hark_r"), ids(w))
        assertEquals(l, withLive(l + at("r", 3, "答"), "hark_r", "答").dropLast(1))
    }

    @Test fun pushedOutKeptWithoutScrolling() {
        val o1 = seenLatest(CaOlder(), CaPage(listOf(at("a", 1), at("b", 2)), true, "x"))
        val o2 = seenLatest(o1, CaPage(listOf(at("b", 2), at("c", 3)), true, "y"))
        assertEquals(listOf("a"), ids(o2.items))
        assertEquals("y", o2.next)
    }
}
