package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

// 一条 @ 几个 Agent 画成一块 (#877 盲审, 切点 ui.chat.thread.multi): 与 Web msg-conv.check.ts 读同一份样例
private val CASES = JSONArray(File("../../../protocol/fixtures/msg-card/thread-multi.json").readText())

private fun objs(a: JSONArray) = (0 until a.length()).map(a::getJSONObject)
private fun longs(a: JSONArray) = (0 until a.length()).map { a.getLong(it) }

class ThreadMultiTest {
    @Test
    fun 同样例() = objs(CASES).forEach { c ->
        val threads = objs(c.getJSONArray("threads")).map { BridgeThread(it.getLong("root"), it.getString("agent"), longs(it.getJSONArray("replies")), it.optBoolean("fold", true)) }
        val w = c.getJSONObject("want")
        val want = ThreadBlock(
            w.getString("key"), if (w.has("line")) w.getString("line") else null, w.getBoolean("toggle"), w.getInt("hidden"),
            objs(w.getJSONArray("segs")).map { ThreadSeg(it.getString("agent"), longs(it.getJSONArray("seqs"))) },
        )
        assertEquals(want, ThreadMulti.block(threads, c.getBoolean("open")), c.getString("name"))
    }
}
