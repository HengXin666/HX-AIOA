package com.hengxin.aioa.ui.chat

import org.json.JSONObject
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class TopicStillTextTest {
    private val zone = ZoneId.of("Asia/Shanghai")
    // 2026-01-01 00:08 东八区
    private val now = 1767197280000L
    private val min = 60_000L
    private fun topic(at: Long, budget: TopicBudget? = null) =
        Topic(2423, "g1", "议题卡结构化字段", TopicStatus.Open, TopicCard("x"), at = at, last = at, count = 1, track = TopicTrackData(budget = budget))

    @Test
    fun 页头副行写群名与开的时刻() {
        assertEquals("AIOA 开发群 · 开于 1 月 1 日 00:04", TopicStill.pageSub("AIOA 开发群", topic(now - 4 * min), now, zone))
        assertEquals("开于 2025 年 12 月 31 日 23:58", TopicStill.pageSub("", topic(now - 10 * min), now + 366 * 24 * 60 * min, zone))
    }

    @Test
    fun 原话出处有时间写时间没有写序号() {
        val s = TopicSource("g1", 48210, "原话", "你")
        assertEquals("你 · 1 月 1 日 00:06", TopicStill.cite(s, now - 2 * min, now, zone))
        assertEquals("你 · #48210", TopicStill.cite(s, null, now, zone))
    }

    @Test
    fun 轮数只在设了预算时写() {
        assertEquals("轮数 7 / 20", TopicStill.rounds(topic(now, TopicBudget(20, 7))))
        assertNull(TopicStill.rounds(topic(now)))
        assertNull(TopicStill.rounds(topic(now, TopicBudget(0, 3))))
        assertEquals(TopicBudget(20, 7), TopicTrack.parse(JSONObject("""{"budget":{"turns":20,"tokens":0,"used":{"turns":7,"tokens":0}}}""")).budget)
    }
}
