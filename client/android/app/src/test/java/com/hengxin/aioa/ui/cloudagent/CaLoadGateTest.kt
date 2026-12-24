package com.hengxin.aioa.ui.cloudagent

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class CaLoadGateTest {
    private val gap = 50L

    @Test
    fun 一阵_100_个触发只取两次_第一个马上取_其余合成一次() = runBlocking {
        var calls = 0
        val gate = CaLoadGate<Int>(gap)
        val got = (1..100).map { async { gate.run { calls++; delay(10); calls } } }.awaitAll()
        assertEquals(2, calls)
        assertEquals(setOf(1, 2), got.toSet())
    }

    @Test
    fun 取着时来的触发合成下一次() = runBlocking {
        var calls = 0
        val gate = CaLoadGate<Int>(gap)
        val first = async { gate.run { calls++; delay(30); calls } }
        delay(5)
        val during = (1..50).map { async { gate.run { calls++; delay(10); calls } } }
        assertEquals(1, first.await())
        assertEquals(setOf(2), during.awaitAll().toSet())
        assertEquals(2, calls)
    }

    @Test
    fun 两次开始至少隔_gap() = runBlocking {
        val starts = mutableListOf<Long>()
        // 与 delay 同用单调时钟, 并容 1ms 取整: 门记 lastAt 与块里取时之间可能跨过一个毫秒刻度, 原写法偶发差 1ms 变红
        val mono = { System.nanoTime() / 1_000_000 }
        val gate = CaLoadGate<Unit>(gap, mono)
        gate.run { starts += mono() }
        gate.run { starts += mono() }
        assertTrue(starts[1] - starts[0] >= gap - 1)
    }
}
