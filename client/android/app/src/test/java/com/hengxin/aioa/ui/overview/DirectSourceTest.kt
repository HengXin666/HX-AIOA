package com.hengxin.aioa.ui.overview

import com.hengxin.aioa.kit.BotRow
import com.hengxin.aioa.kit.OvHost
import com.hengxin.aioa.kit.applyDiff
import com.hengxin.aioa.kit.bjDayStart
import com.hengxin.aioa.kit.bjHHmm
import com.hengxin.aioa.kit.dur
import com.hengxin.aioa.kit.routeOrder
import com.hengxin.aioa.kit.sortRows
import com.hengxin.aioa.kit.sseParse
import com.hengxin.aioa.kit.todayMs
import org.junit.Assert.assertEquals
import org.junit.Test

// #1115 P6: 与 Web direct-source.check.ts 同几条
class DirectSourceTest {
    private fun row(id: String, state: String = "quiet", attention: Int = 0, last: Long = 0, running: Boolean = false, segs: List<Pair<Long, Long>> = emptyList(), ms: Long = 0) =
        BotRow(id, id, "main", "HX-AIOA", state, 1, "", "", attention, running, last, ms, segs)

    @Test fun sseFramesAndKeepsTail() {
        val got = mutableListOf<Pair<String, String>>()
        val rest = sseParse(": ping\n\nevent: snap\ndata: {\"rows\":[]}\n\nevent: diff\ndata: {\"ro") { e, d -> got += e to d }
        assertEquals(listOf("snap" to "{\"rows\":[]}"), got)
        assertEquals("event: diff\ndata: {\"ro", rest)
    }

    @Test fun diffReplacesAddsDrops() {
        val out = applyDiff(listOf(row("a"), row("b")), listOf(row("b", "working"), row("c")), listOf("a"))
        assertEquals(listOf("b" to "working", "c" to "quiet"), out.map { it.id to it.state })
    }

    @Test fun routeTriesLastSuccessFirst() {
        val hs = listOf(OvHost("vps", "vps", "https://a"), OvHost("arch", "hx-arch", "https://b"))
        assertEquals(listOf("arch", "vps"), routeOrder(hs, "arch").map { it.conn })
        assertEquals(listOf("vps", "arch"), routeOrder(hs, null).map { it.conn })
    }

    @Test fun beijingMidnightAndLocalTick() {
        val t = 1_798_077_600_000L // 2026-12-24T02:00:00Z = 北京 10:00
        assertEquals(1_798_041_600_000L, bjDayStart(t)) // 2026-12-23T16:00:00Z
        val r = row("x", "working", running = true, segs = listOf(t - 600_000 to t), ms = 600_000)
        assertEquals(660_000L, todayMs(r, t + 60_000))
        assertEquals(600_000L, todayMs(r.copy(running = false), t + 60_000))
        assertEquals("1 小时 5 分", dur(3_900_000))
        assertEquals("10:00", bjHHmm(t))
    }

    @Test fun attentionThenWorkingFirst() {
        val out = sortRows(listOf(row("q", last = 9), row("w", "working", last = 1), row("a", attention = 1)))
        assertEquals(listOf("a", "w", "q"), out.map { it.id })
    }
}
