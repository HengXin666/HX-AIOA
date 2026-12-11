package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 没打开过的群里的人也要有真头像 (#465): 本机没有的 uid 攒成一批问服务端, 回包按发送者 id 记下。 */
class FaceAskTest {
    @Test
    fun unseenPersonIsAskedOnce() {
        val ask = FaceAsk()
        assertTrue(ask.want("user:u_b"))
        assertTrue(ask.want("user:u_c"))
        assertEquals(listOf("u_b", "u_c"), ask.take())
        assertFalse(ask.want("user:u_b"))
        assertEquals(emptyList(), ask.take())
    }

    @Test
    fun onlyPeopleAreAsked() {
        val ask = FaceAsk()
        assertFalse(ask.want("agent:k1"))
        assertFalse(ask.want("github"))
        assertFalse(ask.want("user:"))
        assertEquals(emptyList(), ask.take())
    }

    @Test
    fun batchesAreCapped() {
        val ask = FaceAsk()
        (0 until 150).forEach { ask.want("user:u_$it") }
        assertEquals(100, ask.take().size)
        assertEquals(50, ask.take().size)
    }

    @Test
    fun failedBatchCanBeAskedAgain() {
        val ask = FaceAsk()
        ask.want("user:u_b")
        ask.failed(ask.take())
        assertTrue(ask.want("user:u_b"))
        assertEquals(listOf("u_b"), ask.take())
    }

    @Test
    fun decodeKeysBySender() {
        assertEquals(mapOf("user:u_b" to "face_b"), FaceAsk.decode(JSONObject("""{"faces":{"u_b":"face_b","u_c":""}}""")))
        assertEquals(emptyMap(), FaceAsk.decode(JSONObject("""{"nope":1}""")))
    }
}
