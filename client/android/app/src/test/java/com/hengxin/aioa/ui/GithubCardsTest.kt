package com.hengxin.aioa.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** GitHub 页数据卡 (布局 v2): CI 成功率只算跑完的。 */
class GithubCardsTest {
    @Test
    fun CI成功率只算跑完的() {
        val t = ciTally(listOf(CiStatus.SUCCESS, CiStatus.SUCCESS, CiStatus.FAILURE, CiStatus.RUNNING, null))
        assertEquals(CiTally(2, 1, 1, 1), t)
        assertEquals(5, t.total)
        assertEquals(67, t.rate)
        assertNull(ciTally(listOf(CiStatus.RUNNING)).rate)
    }
}
