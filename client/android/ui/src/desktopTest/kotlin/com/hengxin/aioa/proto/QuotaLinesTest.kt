package com.hengxin.aioa.proto

import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// 与 Web gesture.check.ts 的右栏额度同一组样例 (#688)
class QuotaLinesTest {
    private val zone = ZoneId.of("Asia/Shanghai")
    private fun at(y: Int, mo: Int, d: Int, h: Int = 0, mi: Int = 0) = LocalDateTime.of(y, mo, d, h, mi).atZone(zone).toInstant().toEpochMilli()
    private val now = at(2026, 12, 14, 21)
    private val midnight = at(2026, 12, 15)
    private val meters = listOf(
        QuotaMeter("daily", "今日额度", 280.0, 1000.0, "token", 28.0, midnight),
        QuotaMeter("pool", "周期额度", 9200.0, 10000.0, "token", 92.0, at(2026, 12, 31)),
        QuotaMeter("primary", "使用率", 75.0, 100.0, "percent", 75.0),
    )

    @Test fun 三项各一段() {
        val lines = QuotaLines.of(null, meters, now, zone)
        assertEquals(
            listOf(listOf("今日", "剩 72%", "success", "00:00 刷新"), listOf("周期", "剩 8%", "danger", "12-31 刷新"), listOf("使用率", "剩 25%", "warning", "")),
            lines.map { listOf(it.label, it.value, it.tone, it.reset ?: "") },
        )
        assertEquals("今日额度 280 / 1000, 00:00 刷新", lines[0].title)
        assertEquals("使用率 已用 75%", lines[2].title)
    }

    @Test fun 出错一段_原因在全文() {
        val l = QuotaLines.of("Muse 额度查询需要先打开 Web UI", emptyList(), now, zone)
        assertEquals(listOf(Triple("额度出错", "danger", "Muse 额度查询需要先打开 Web UI")), l.map { Triple(it.value, it.tone, it.title) })
    }

    @Test fun 没给百分比按用量算() {
        assertEquals("剩 75%", QuotaLines.of(null, listOf(QuotaMeter("used", "额度", 1.0, 4.0, "count")), now, zone)[0].value)
    }

    @Test fun 名字与刷新时刻() {
        assertEquals(listOf("Token", "额度", "总额度"), listOf("Token 额度", "额度", "总额度").map(QuotaLines::short))
        assertEquals("00:00", QuotaLines.reset(midnight, now, zone))
        assertEquals("12-31", QuotaLines.reset(at(2026, 12, 31), now, zone))
        assertNull(QuotaLines.of(null, listOf(meters[0].copy(resetAt = now - 1)), now, zone)[0].reset, "已过的刷新时间不写")
    }
}
