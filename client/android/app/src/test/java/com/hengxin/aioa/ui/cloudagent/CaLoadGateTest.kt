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
        val gate = CaLoadGate<Unit>(gap)
        gate.run { starts += System.currentTimeMillis() }
        gate.run { starts += System.currentTimeMillis() }
        assertTrue(starts[1] - starts[0] >= gap)
    }
}
