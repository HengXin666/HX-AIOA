package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 原始记录 (#2120 三): 同 Web RawLog.tsx 的 joinPage / hiddenInConvo
class CaRawLogTest {
    private fun msg(id: String, text: String = "hi") = JSONObject().put("id", id).put("role", "assistant").put("text", text).put("blocks", org.json.JSONArray()).put("createdAt", 1L)

    @Test fun 原文与解析后同序() {
        val o = JSONObject().put("messages", org.json.JSONArray().put(msg("m1")).put(msg("m2")))
            .put("raw", org.json.JSONArray().put(JSONObject().put("id", "m1").put("extra", 1)).put(JSONObject().put("id", "m2")))
            .put("hasMore", true).put("nextBefore", "c1")
        val log = CaRawLogs.page(o)
        assertTrue(log.hasRaw)
        assertEquals(listOf("m1", "m2"), log.rows.map { it.id })
        assertTrue(log.rows[0].raw!!.contains("\"extra\": 1"))
        assertTrue(log.more)
        assertEquals("c1", log.next)
        assertTrue(CaRawLogs.all(log, raw = true).startsWith("[\n{"))
    }

    @Test fun 旧服务端没有原文() {
        val log = CaRawLogs.page(JSONObject().put("messages", org.json.JSONArray().put(msg("m1"))))
        assertFalse(log.hasRaw)
        assertNull(log.rows[0].raw)
        assertFalse(log.more)
        assertEquals("null", CaRawLogs.text(log.rows[0], raw = true))
    }

    @Test fun 更早一页接到前面去重() {
        val newer = CaRawLogs.page(JSONObject().put("messages", org.json.JSONArray().put(msg("m2")).put(msg("m3"))))
        val older = CaRawLogs.page(JSONObject().put("messages", org.json.JSONArray().put(msg("m1")).put(msg("m2"))), newer)
        assertEquals(listOf("m1", "m2", "m3"), older.rows.map { it.id })
    }

    @Test fun 对话页不画的标出() {
        val log = CaRawLogs.page(JSONObject().put("messages", org.json.JSONArray().put(msg("m1", text = " ")).put(msg("m2"))))
        assertTrue(log.rows[0].hidden)
        assertFalse(log.rows[1].hidden)
        assertTrue(CaRawLogs.meta(log.rows[0], "12/29 10:00:00").endsWith("(对话页不画)"))
        assertTrue(CaRawLogs.hidden(JSONObject()))
    }

    @Test fun 游标不合法不翻页() {
        val log = CaRawLogs.page(JSONObject().put("messages", org.json.JSONArray()).put("hasMore", true).put("nextBefore", "a b"))
        assertFalse(log.more)
        assertNull(log.next)
    }
}
