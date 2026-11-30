package com.hengxin.aioa.ui.term

import com.hengxin.aioa.proto.ServerFrame
import org.json.JSONObject
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** 安卓端终端断线接回 (#206): 不关窗口, 凭证接回, 按序号去重, 断线输入排队, 回 ack。 */
class TermHubTest {
    private class Sink : TermSink {
        val out = StringBuilder()
        val events = mutableListOf<String>()
        override fun ready(trunc: Boolean) { events += if (trunc) "ready-trunc" else "ready" }
        override fun data(b64: String) { out.append(String(Base64.getDecoder().decode(b64))) }
        override fun reconnecting(reason: String?) { events += "reconnecting" }
        override fun closed(reason: String?) { events += "closed:$reason" }
    }

    private val sent = mutableListOf<JSONObject>()
    private val timers = mutableListOf<() -> Unit>()
    private var t = 0L
    private val hub = TermHub({ sent += JSONObject(it); true }, { _, task -> timers += task }, { t }, { _, _ -> })
    private fun b64(s: String) = Base64.getEncoder().encodeToString(s.toByteArray())
    private fun last(type: String) = sent.last { it.getString("t") == type }

    @Test
    fun 断线后凭证接回并去重() {
        val sink = Sink()
        hub.open("s", "nas", "tk", 80, 24, sink)
        hub.onFrame(ServerFrame.TermReady("s", "r1", 0, false))
        assertEquals(0L, last("term_ack").getLong("seq"))
        hub.onFrame(ServerFrame.TermData("s", b64("hello "), 0))
        hub.onOffline()
        assertTrue("reconnecting" in sink.events)
        hub.input("s", b64("ls\n"))
        assertTrue(sent.none { it.getString("t") == "term" })
        hub.onOnline()
        val att = last("term_attach")
        assertEquals("r1", att.getString("resume"))
        assertEquals(6L, att.getLong("from"))
        assertEquals("nas", att.getString("subject"))
        hub.onFrame(ServerFrame.TermReady("s", "r2", 6, false))
        // 补发与已收重叠的部分去掉
        hub.onFrame(ServerFrame.TermData("s", b64("lo world"), 3))
        hub.onFrame(ServerFrame.TermData("s", b64("world"), 6))
        assertEquals("hello world", sink.out.toString())
        assertEquals(b64("ls\n"), last("term").getString("d"))
        hub.onOffline()
        hub.onOnline()
        assertEquals("r2", last("term_attach").getString("resume"))
    }

    @Test
    fun 主机暂时不在时退避重试_断开太久放弃() {
        val sink = Sink()
        hub.open("s", "nas", "tk", 80, 24, sink)
        hub.onFrame(ServerFrame.TermReady("s", "r1", 0, false))
        hub.onFrame(ServerFrame.TermDetach("s", "主机断开"))
        val before = sent.count { it.getString("t") == "term_attach" }
        timers.removeAt(0)()
        assertEquals(before + 1, sent.count { it.getString("t") == "term_attach" })
        hub.onFrame(ServerFrame.TermDetach("s", "主机断开"))
        t += 31 * 60_000L
        timers.removeAt(timers.lastIndex)()
        assertEquals("closed:断开太久, 会话已结束", sink.events.last())
    }

    @Test
    fun 每六十四KB回一次ack() {
        hub.open("s", "nas", "tk", 80, 24, Sink())
        hub.onFrame(ServerFrame.TermReady("s", "r1", 0, false))
        val chunk = b64("x".repeat(32 * 1024))
        hub.onFrame(ServerFrame.TermData("s", chunk, 0))
        assertEquals(0L, last("term_ack").getLong("seq"))
        hub.onFrame(ServerFrame.TermData("s", chunk, 32 * 1024L))
        assertEquals(64 * 1024L, last("term_ack").getLong("seq"))
    }
}
