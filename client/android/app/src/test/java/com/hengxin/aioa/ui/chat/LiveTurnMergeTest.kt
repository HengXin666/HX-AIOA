package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.toMsg
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 进行中的回合卡 (#22166): turn / turn_gone 帧的解码 (同协议 parseTurnFrame) 与群流合并 (首段插的那一行原地顶替, 落定后以 ev 为准); 纯规则的单测在 :ui 桌面的 LiveTurnsTest。 */
class LiveTurnMergeTest {
    private fun ev(id: String, dk: String, seq: Long, state: String, text: String, rev: Long = 0, topic: Long? = null) =
        """{"id":"$id","seq":$seq,${if (rev > 0) "\"rev\":$rev," else ""}"ts":100,"kind":"event","source":{"id":"ctx:g_hark","name":"Hark","type":"ctx"},"priority":"happening","channel":"1001","dedupeKey":"$dk",${topic?.let { "\"topic\":$it," } ?: ""}"data":{"title":"x","card":{"state":"$state","parts":[{"type":"markdown","text":"$text"}]}}}"""

    private fun turnFrame(vararg evs: String, full: Boolean = false) =
        """{"t":"turn","channel":"1001","turns":[${evs.joinToString(",") { """{"key":"ctx:g_hark|${Regex("\"dedupeKey\":\"([^\"]+)\"").find(it)!!.groupValues[1]}","ev":$it}""" }}]${if (full) ",\"full\":true" else ""}}"""

    @Test fun 解码turn与turn_gone() {
        val f = assertIs<ServerFrame.Turn>(Frames.parse(turnFrame(ev("e1", "bridge:10", 0, "going", "在想"), full = true)))
        assertEquals("1001", f.channel)
        assertTrue(f.full)
        assertEquals("ctx:g_hark|bridge:10", f.turns.single().key)
        assertEquals("e1", f.turns.single().id)
        val g = assertIs<ServerFrame.TurnGone>(Frames.parse("""{"t":"turn_gone","channel":"1001","keys":["ctx:g_hark|bridge:10",3]}"""))
        assertEquals(listOf("ctx:g_hark|bridge:10"), g.keys)
        // 没有群, turns 不是数组: 不认
        assertNull(Frames.parse("""{"t":"turn","turns":[]}"""))
        assertNull(Frames.parse("""{"t":"turn","channel":"1001"}"""))
        assertNull(Frames.parse("""{"t":"turn_gone","channel":"1001"}"""))
    }

    @Test fun 原地顶替与排在最后() {
        val row = Frames.parse("""{"t":"ev","ev":${ev("e1", "bridge:10", 57, "going", "第一段")}}""").let { assertIs<ServerFrame.Ev>(it) }.ev
        val before = Frames.parse("""{"t":"ev","ev":${ev("m1", "x", 56, "done", "前一条")}}""").let { assertIs<ServerFrame.Ev>(it) }.ev
        val turns = assertIs<ServerFrame.Turn>(Frames.parse(turnFrame(ev("e1", "bridge:10", 57, "going", "第二段"), ev("e2", "bridge:10#2", 0, "going", "拆出的")))).turns
        val msgs = listOf(before, row).map { it.toMsg() }
        val m = liveMerge(msgs, turns)
        // 首段插的那一行原地换成临时卡的内容, 位置 (seq) 不变
        assertEquals(listOf(56L, 57L), m.messages.map { it.seq })
        assertTrue(m.messages[1].card!!.contains("第二段"))
        // 还没有 ev 行的画在最后
        assertEquals(listOf("e2"), m.tail.map { it.id })
        assertEquals("live:ctx:g_hark|bridge:10#2", liveId(m.tail.single()))
        // 原地落定 (rev, done) 到了: 以 ev 为准
        val settled = Frames.parse("""{"t":"ev","ev":${ev("e1", "bridge:10", 57, "done", "最终", rev = 60)}}""").let { assertIs<ServerFrame.Ev>(it) }.ev
        val after = liveMerge(listOf(before, settled).map { it.toMsg() }, turns)
        assertTrue(after.messages[1].card!!.contains("最终"))
        // 议题里的不进群流
        val inTopic = assertIs<ServerFrame.Turn>(Frames.parse(turnFrame(ev("e9", "bridge:20", 0, "going", "议题里", topic = 7)))).turns
        assertTrue(liveMerge(msgs, inTopic).tail.isEmpty())
        assertEquals(listOf("e9"), liveMerge(emptyList(), inTopic, 7).tail.map { it.id })
    }
}
