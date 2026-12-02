package com.hengxin.aioa.ui.cloudagent

import androidx.compose.ui.graphics.Color
import com.hengxin.aioa.kit.AgentPhase
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.SendState
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 云 Agent 对话接 ChatRoom 的适配 (CaRoom.kt): 引用降级, 消息映射, 回显认领, 工具进度 -> Agent 阶段
class CaRoomTest {
    private val me = Who("me", "我", WhoKind.Me, Color.Blue)
    private val agent = Who("acc", "Hark", WhoKind.Agent, Color.Red)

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

    @Test fun splitQuoteRoundTrips() {
        assertEquals("原文" to "好的", splitQuote(quoteBody("原文", "好的")))
        assertEquals(null to "普通", splitQuote("普通"))
    }

    @Test fun mapsMineAndAgentSkippingEmpty() {
        val view = listOf(
            CaMessage("u1", true, "hi", emptyList(), 1_000),
            CaMessage("empty", false, "", emptyList(), 1_500),
            CaMessage("a1", false, "", listOf(CaBlock.Md("回复"), CaBlock.Tool("bash", "done", null)), 0),
        )
        val out = toRoom(view, me, agent, mapOf("u1" to "local-3"), 9_999)
        assertEquals(listOf("local-3", "a1"), out.map { it.id })
        assertEquals(me, out[0].who)
        assertEquals(agent, out[1].who)
        assertEquals("回复", out[1].text)
        // 缺时间沿用上一条
        assertEquals(out[0].time, out[1].time)
    }

    @Test fun quotedMineHangsOnQuotedMessage() {
        val view = listOf(
            CaMessage("a1", false, "原来的回复", emptyList(), 1),
            CaMessage("u2", true, quoteBody("原来的回复", "接着说"), emptyList(), 2),
        )
        val out = toRoom(view, me, agent, emptyMap(), 3)
        assertEquals("接着说", out[1].text)
        assertEquals("a1", out[1].replyTo)
    }

    @Test fun phaseFollowsLiveTools() {
        assertEquals(AgentPhase.Thinking, phaseOf(null, ""))
        assertEquals(AgentPhase.Writing, phaseOf(emptyList(), "字"))
        assertEquals(AgentPhase.Tool("bash"), phaseOf(listOf(CaLiveTool("bash", "running", null)), "字"))
        assertEquals(AgentPhase.Reading("a.kt"), phaseOf(listOf(CaLiveTool("read_file", "running", "a.kt")), ""))
    }

    @Test fun echoKeepsLocalBubbleAndWorkingGoesLast() {
        val room = ChatRoomState(me)
        val ca = CaRoom(room)
        room.append(ChatMsg("local-0", me, "好的", "10:00", state = SendState.Sent))
        ca.sent("local-0", "好的")
        ca.sync(listOf(CaMessage("u1", true, " 好的 ", emptyList(), 1)), CaWorking(WORKING_ID, "", null), null, me, agent, 2)
        assertEquals(listOf("local-0", WORKING_ID), room.messages.map { it.id })
        assertTrue(room.messages.last().streaming)
        // 回复落定: 临时气泡换成云端那条, 阶段清掉; 失败的在最后标出来
        ca.sync(listOf(CaMessage("u1", true, "好的", emptyList(), 1), CaMessage("a1", false, "完成", emptyList(), 3)), null, "被中断", me, agent, 4)
        assertEquals(listOf("local-0", "a1", FAILED_ID), room.messages.map { it.id })
        assertTrue(room.status.isEmpty())
        assertEquals("完成", ca.source["a1"]?.text)
        ca.reset()
        assertTrue(room.messages.isEmpty())
        assertNull(ca.source["a1"])
    }
}
