package com.hengxin.aioa.ui.cloudagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 云 Agent 对话复用群聊列表的适配 (CaThread.kt): 引用降级与消息映射
class CaThreadTest {
    @Test fun quotePrefixTakesFirst80CharsOnOneLine() {
        val long = "第一行\n\n第二行 " + "字".repeat(100)
        val out = quoteBody(long, "正文")
        val head = out.substringBefore("\n")
        assertTrue(head.startsWith("> 第一行 第二行 "))
        assertEquals(2 + QUOTE_MAX, head.length)
        assertEquals("正文", out.substringAfter("\n\n"))
    }

    @Test fun quoteDoesNotSplitSurrogatePair() {
        val q = "a".repeat(QUOTE_MAX - 1) + "😀tail"
        val head = quoteBody(q, "x").substringBefore("\n")
        assertEquals("> " + "a".repeat(QUOTE_MAX - 1), head)
    }

    @Test fun blankQuoteKeepsBody() = assertEquals("x", quoteBody("  \n ", "x"))

    @Test fun mapsMineAndAgentWithStableSeqAndTime() {
        val view = listOf(
            CaMessage("u1", true, "hi", emptyList(), 1_000),
            CaMessage("empty", false, "", emptyList(), 1_500),
            CaMessage("a1", false, "", listOf(CaBlock.Md("回复"), CaBlock.Tool("bash", "done", null)), 0),
        )
        val out = toThread(view, "我", "Hark", "acc", 9_999)
        assertEquals(2, out.size)
        val (me, agent) = out
        assertTrue(me.mine)
        assertEquals("u1", me.cid)
        assertEquals("我", me.src)
        assertNull(me.sid)
        assertFalse(agent.mine)
        assertNull(agent.cid)
        assertEquals("Hark", agent.src)
        assertEquals("cloud-agent:acc", agent.sid)
        assertEquals("回复", agent.text)
        assertEquals("a1", agent.id)
        assertEquals(listOf(1L, 2L), out.map { it.seq })
        // 缺时间沿用上一条
        assertEquals(1_000L, agent.ts)
    }

    @Test fun hostSendsQuotedBodyAndClearsReply() {
        var sent: String? = null
        val host = CaComposerHost { sent = it; true }
        host.replyTo = toThread(listOf(CaMessage("a", false, "原文", emptyList(), 1)), "我", "A", "x", 1).first()
        assertTrue(host.send(" 好的 ", emptyList()))
        assertEquals("> 原文\n\n好的", sent)
        assertNull(host.replyTo)
        assertFalse(host.send("  ", emptyList()))
    }
}
