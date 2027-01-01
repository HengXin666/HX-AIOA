package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 发送超时 (#321 M6, 常量照协议 SEND_TIMEOUT_MS #528): 交给连接后超时没回显才算失败, 没交出的不计时 */
class SendAckTest {
    private val t0 = 1_000_000L

    @Test
    fun expiresAfterTimeout() {
        assertEquals(10_000L, ChatRules.SEND_TIMEOUT_MS)
        assertFalse(ChatRules.sendExpired(t0, t0 + ChatRules.SEND_TIMEOUT_MS - 1))
        assertTrue(ChatRules.sendExpired(t0, t0 + ChatRules.SEND_TIMEOUT_MS))
    }

    @Test
    fun notHandedOverNeverExpires() {
        assertFalse(ChatRules.sendExpired(0L, t0 + ChatRules.SEND_TIMEOUT_MS * 10))
        assertEquals("c1", ChatRules.retryCid("c1"))
    }
}
