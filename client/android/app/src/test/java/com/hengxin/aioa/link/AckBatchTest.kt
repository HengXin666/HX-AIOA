package com.hengxin.aioa.link

import org.junit.Assert.assertEquals
import org.junit.Test

class AckBatchTest {
    private val timers = ArrayList<() -> Unit>()
    private val sent = ArrayList<Long>()
    private val batch = AckBatch(ACK_WINDOW_MS, { _, f -> timers.add(f) }) { sent.add(it) }
    private fun fire() = timers.toList().also { timers.clear() }.forEach { it() }

    // 一阵连发: 新消息 10..12, 进度卡 12 反复更新 20 次, 补拉的旧事件 3..9; 改前 30 次 ack, 改后 1 次报最大的
    @Test fun burstSendsMaxOnce() {
        for (s in 10L..12L) batch.ack(s)
        repeat(20) { batch.ack(12) }
        for (s in 3L..9L) batch.ack(s)
        fire()
        assertEquals(listOf(12L), sent)
    }

    @Test fun sameOrOlderSeqAfterSendIsSkipped() {
        batch.ack(5)
        fire()
        batch.ack(5)
        batch.ack(4)
        assertEquals(0, timers.size)
        batch.ack(6)
        fire()
        assertEquals(listOf(5L, 6L), sent)
    }

    @Test fun oneTimerPerWindow() {
        batch.ack(1)
        batch.ack(2)
        batch.ack(3)
        assertEquals(1, timers.size)
        fire()
        assertEquals(listOf(3L), sent)
    }
}
