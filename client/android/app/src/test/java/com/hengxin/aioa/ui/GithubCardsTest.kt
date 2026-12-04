package com.hengxin.aioa.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** GitHub 页数据卡 (布局 v2): CI 成功率只算跑完的, 横轴只标头中尾, 均值一位小数。 */
class GithubCardsTest {
    @Test
    fun CI成功率只算跑完的() {
        val t = ciTally(listOf(CiStatus.SUCCESS, CiStatus.SUCCESS, CiStatus.FAILURE, CiStatus.RUNNING, null))
        assertEquals(CiTally(2, 1, 1, 1), t)
        assertEquals(5, t.total)
        assertEquals(67, t.rate)
        assertNull(ciTally(listOf(CiStatus.RUNNING)).rate)
    }

    @Test
    fun 横轴只标头中尾() {
        val days = (20..30).map { "2026-11-$it" } + listOf("2026-12-01", "2026-12-02", "2026-12-03")
        val t = sparseTicks(days, weekly = false)
        assertEquals(14, t.size)
        assertEquals("20", t[0])
        assertEquals("26", t[6])
        assertEquals("3", t[13])
        assertEquals(3, t.count { it.isNotEmpty() })
        assertEquals("11-23", sparseTicks(listOf("2026-11-23"), weekly = true)[0])
    }

    @Test
    fun 均值一位小数() {
        assertEquals(2.3f, meanOf(listOf(1, 2, 4)))
        assertEquals(0f, meanOf(emptyList()))
    }
}
