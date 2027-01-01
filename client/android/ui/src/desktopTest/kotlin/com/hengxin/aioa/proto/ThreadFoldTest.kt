package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// 协作线程折叠 (#2595, 切点 ui.topic.thread.fold): 与服务端 thread-fold-2595.test.ts 同一组样例
class ThreadFoldTest {
    private data class M(val seq: Long, val data: JSONObject?)
    private fun step(seq: Long, id: String, kind: String = "request") = M(seq, JSONObject().put("thread", JSONObject().put("id", id).put("seq", 1).put("kind", kind)))
    private fun reply(seq: Long, id: String) = M(seq, JSONObject().put("threadReply", JSONObject().put("id", id)))
    private fun plain(seq: Long) = M(seq, JSONObject().put("text", "m$seq"))

    @Test
    fun 每条线程一行画在最新一条的位置() {
        val items = listOf(plain(1), step(2, "t7"), reply(3, "t7"), plain(4), step(5, "t9"), step(6, "t7", "ack"), step(7, "t7", "escalate"))
        val flat = ThreadFold.fold(items, { it.seq }) { ThreadFold.threadOf(it.data) }.map {
            when (it) {
                is ThreadFoldRow.Msg -> it.msg.seq.toString()
                is ThreadFoldRow.Fold -> "${it.thread}@${it.seq}x${it.n}"
            }
        }
        assertEquals(listOf("1", "4", "t9@5x1", "t7@6x3", "7"), flat)
    }

    @Test
    fun 文案与协议同() {
        assertEquals("t7 新回复 · 打开线程", ThreadFold.text("t7", 1))
        assertEquals("t7 3 条新回复 · 打开线程", ThreadFold.text("t7", 3))
        assertNull(ThreadFold.threadOf(step(1, "t7", "escalate").data))
        assertNull(ThreadFold.threadOf(null))
        assertEquals("t7", ThreadFold.threadOf(reply(1, "t7").data))
    }
}
