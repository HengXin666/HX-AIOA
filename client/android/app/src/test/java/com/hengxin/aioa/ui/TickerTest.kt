package com.hengxin.aioa.ui

import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class TickerTest {
    private class Stop : CancellationException("停")

    private fun ticks(on: Boolean, rounds: Int): Pair<List<Int>, List<Long>> {
        val got = mutableListOf<Int>()
        val slept = mutableListOf<Long>()
        var n = 0
        runBlocking {
            try {
                tickWhile(on, PERIOD, { ++n }, { ms -> slept += ms; if (slept.size >= rounds) throw Stop() }) { got += it }
            } catch (stop: Stop) {
                assertEquals(rounds, slept.size, stop.message)
            }
        }
        return got to slept
    }

    @Test
    fun offReadsNothing() {
        val (got, slept) = ticks(on = false, rounds = 3)
        assertTrue(got.isEmpty())
        assertTrue(slept.isEmpty())
    }

    @Test
    fun onReadsFirstThenEveryPeriod() {
        val (got, slept) = ticks(on = true, rounds = 3)
        assertEquals(listOf(1, 2, 3), got)
        assertEquals(List(3) { PERIOD }, slept)
    }

    // rememberTicking 把 read 包成取最新闭包的提供者: 中途换了 read, 下一格就读新的
    @Test
    fun readsLatestProvider() {
        var read: () -> Int = { 1 }
        val got = mutableListOf<Int>()
        runBlocking {
            try {
                tickWhile(true, PERIOD, { read() }, { if (got.size >= 2) throw Stop(); read = { 2 } }) { got += it }
            } catch (stop: Stop) {
                assertEquals(2, got.size, stop.message)
            }
        }
        assertEquals(listOf(1, 2), got)
    }

    // 界面里不看生命周期的时钟定时器: while (true) 里 delay 后取当前时间, 应改用 rememberTicking
    @Test
    fun noUngatedClockLoops() {
        val files = File("src/main/java").walk().filter { it.extension == "kt" }.toList()
        assertTrue(files.size > MIN_FILES, "没扫到源码")
        val bad = files.flatMap { f ->
            val src = f.readText()
            Regex("""while \(true\)\s*\{""").findAll(src).mapNotNull { m ->
                val body = src.substring(m.range.last, minOf(src.length, m.range.last + WINDOW))
                if ("delay(" in body && "System.currentTimeMillis()" in body) "${f.name}:${src.take(m.range.first).count { it == '\n' } + 1}" else null
            }.toList()
        }
        assertTrue(bad.isEmpty(), "界面时钟定时器在后台也会走, 改用 rememberTicking: $bad")
    }

    private companion object {
        const val PERIOD = 1_000L
        const val WINDOW = 160
        const val MIN_FILES = 50
    }
}
