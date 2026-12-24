package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

// 信息流成流前的整理 (#853): 版本更新不进流, 历次走势并成一条, 同题判重
class FeedStreamTest {
    private val day = 86_400_000L

    @Test fun 版本更新不进流() {
        assertTrue(FeedStream.isRelease("已更新到 0.9.19"))
        assertTrue(FeedStream.isRelease("DeepSeek V3.2 发布"))
        assertTrue(FeedStream.isRelease("Node.js 22.3.0 released"))
        assertFalse(FeedStream.isRelease("RTX 5090 价格更新 1.5万"))
        assertFalse(FeedStream.isRelease("京东 ¥3.5 更新"))
        assertFalse(FeedStream.isRelease("Claude 4.5 降价"))
    }

    @Test fun 指令更新按来源不进流() {
        assertTrue(FeedStream.isNotice("system:guide"))
        assertFalse(FeedStream.isNotice(null))
        assertFalse(FeedStream.isNotice("system:gh"))
        assertFalse(FeedStream.isNotice("agent:k1"))
    }

    @Test fun 两次推送的走势并成长走势() {
        val old = FeedSeries(listOf(1000.0, 990.0), from = 0L, to = 90 * day, currency = "CNY")
        val now = FeedSeries(listOf(980.0, 960.0), from = 150 * day, to = 180 * day, currency = "CNY", label = "到手价")
        val m = assertNotNull(FeedStream.merge(listOf(now, old)))
        assertEquals(listOf(1000.0, 990.0, 980.0, 960.0), m.values)
        assertEquals("到手价", m.label)
        assertEquals("近 6 个月", FeedStream.spanText(m))
    }

    @Test fun 同一时刻以新推送为准() {
        val old = FeedSeries(listOf(1.0, 2.0), at = listOf(day, 2 * day))
        val now = FeedSeries(listOf(3.0, 4.0), at = listOf(2 * day, 3 * day))
        assertEquals(listOf(1.0, 3.0, 4.0), FeedStream.merge(listOf(now, old))?.values)
        assertEquals("近 2 天", FeedStream.spanText(now.copy(at = listOf(day, 3 * day))))
    }

    @Test fun 标题判重忽略空白与标点() {
        assertEquals(FeedStream.titleKey("Claude 降价了!"), FeedStream.titleKey("claude降价了"))
    }
}
