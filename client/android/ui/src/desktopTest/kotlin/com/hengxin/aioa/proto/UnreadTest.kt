package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 会话内未读, 与 Web chat-view/unread.check.ts 同输入同输出 (#399); seq 都乘 100, Web 用了小数。右下浮条的数见 kit ChatUnreadTest。 */
class UnreadTest {
    private fun it(seq: Long, mine: Boolean = false, gone: Boolean = false) = SeenItem(seq * 100, mine, gone)
    private val items = listOf(it(10), it(11, true), it(12), it(13, gone = true), it(14, true), it(15))

    @Test
    fun 第一条未读跳过自己发的与撤回的() {
        val s = Unread.state(items, 1100, more = true)
        assertEquals(1200L, s.first)
        assertEquals(2, s.count)
        assertTrue(s.loaded)
        assertFalse(Unread.state(items.drop(2), 1100, more = true).loaded)
        assertEquals("2 条未读", Unread.aboveLabel(s))
    }

    @Test
    fun 全读过或只有自己发的没有分隔线() {
        val s = Unread.state(items, 1500, more = true)
        assertEquals(0, s.count)
        assertNull(s.first)
        assertEquals(0, Unread.state(listOf(it(20, true), it(21, true)), 1900, more = true).count)
    }

    @Test
    fun 未读开头不在本地时条数是下限() {
        val s = Unread.state(items, 300, more = true)
        assertFalse(s.loaded)
        assertNull(s.first)
        assertEquals(3, s.count)
        assertEquals("3+ 条未读", Unread.aboveLabel(s))
        assertEquals(1000L, Unread.state(items, 300, more = false).first)
    }

    @Test
    fun 页前未读加上本页与跳过去后的浮条同数() {
        val page = items.drop(2)
        val s = Unread.state(page, 300, more = true, gap = UnreadGap(300, 45))
        assertEquals(47, s.count)
        assertFalse(s.loaded)
        assertNull(s.first)
        assertEquals("47 条未读", Unread.aboveLabel(s))
        assertEquals(2, Unread.state(page, 500, more = true, gap = UnreadGap(300, 45)).count)
        assertEquals("${Unread.COUNT_MAX + 2}+ 条未读", Unread.aboveLabel(Unread.state(page, 300, more = true, gap = UnreadGap(300, Unread.COUNT_MAX))))
    }

    @Test
    fun 本地库总数换成页前未读() {
        val page = items.drop(2)
        assertEquals(UnreadGap(300, 45), Unread.gapOf(page, 300, 47))
        assertEquals(UnreadGap(300, 0), Unread.gapOf(page, 300, 1))
    }
}
