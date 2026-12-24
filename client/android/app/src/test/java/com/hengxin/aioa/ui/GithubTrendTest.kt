package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.mixCeil
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals

/** GitHub 走势接口的足迹 (#142): 足迹时间, 纵轴上限。 */
class GithubTrendTest {
    @Test
    fun 足迹时间与纵轴上限() {
        val utc = ZoneId.of("UTC")
        val at = LocalDate.parse("2026-11-26").atStartOfDay(utc).toInstant().toEpochMilli()
        assertEquals("11-26", footDate(at, utc, LocalDate.parse("2026-11-28")))
        assertEquals("2026-11-26", footDate(at, utc, LocalDate.parse("2027-01-02")))
        assertEquals(2f, mixCeil(0f))
        assertEquals(4f, mixCeil(3f))
        assertEquals(10f, mixCeil(10f))
        assertEquals(80f, mixCeil(62f))
        assertEquals(200f, mixCeil(118f))
    }
}
