package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 发送超时 (#321 M6): 交给连接后超时没回显才算失败, 没交出的不计时。 */
class SendAckTest {
    private val t0 = 1_000_000L

    @Test
    fun expiresAfterTimeout() {
        assertFalse(SendAck.expired(t0, t0 + SendAck.TIMEOUT_MS - 1))
        assertTrue(SendAck.expired(t0, t0 + SendAck.TIMEOUT_MS))
    }

    @Test
    fun notHandedOverNeverExpires() {
        assertFalse(SendAck.expired(0L, t0 + SendAck.TIMEOUT_MS * 10))
    }
}
