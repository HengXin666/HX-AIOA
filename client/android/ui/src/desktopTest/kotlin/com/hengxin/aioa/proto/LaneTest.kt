package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals

/** 铃铛分道 (#270), 与 server/test/lane.test.ts 同一张表。 */
class LaneTest {
    private data class Row(override val id: String, override val group: String, override val severity: String, override val ts: Long) : DataEntry

    @Test
    fun laneOfFollowsSourceAndKind() {
        val cases = listOf(
            Triple("@我的会话行", laneOf("event", chat = true), Lane.Collab),
            Triple("成员在会话里 @我", laneOf("event", "u_a", chat = true), Lane.Collab),
            Triple("Agent 任务", laneOf("task"), Lane.Collab),
            Triple("成员发的 need_me 提醒", laneOf("event", "u_a"), Lane.Collab),
            Triple("推送源的告警", laneOf("event"), Lane.Data),
            Triple("推送源的指标", laneOf("metric"), Lane.Data),
            Triple("成员推的指标也是数据", laneOf("metric", "u_a"), Lane.Data),
            Triple("报告", laneOf("report"), Lane.Data),
        )
        cases.forEach { (name, got, want) -> assertEquals(want, got, name) }
    }

    @Test
    fun dataGroupsKeepLatestPinSevereGroupBySource() {
        val groups = dataGroups(
            listOf(
                Row("nas|cpu", "nas", "normal", 1), Row("nas|cpu", "nas", "normal", 5), Row("nas|disk", "nas", "warning", 2),
                Row("ci|build", "GitHub", "normal", 9), Row("kuma|down", "Uptime Kuma", "critical", 3),
            ),
        )
        assertEquals(
            listOf("Uptime Kuma" to listOf("kuma|down@3"), "nas" to listOf("nas|disk@2", "nas|cpu@5"), "GitHub" to listOf("ci|build@9")),
            groups.map { g -> g.group to g.items.map { "${it.id}@${it.ts}" } },
        )
    }

    @Test
    fun bellCountsCollabAndUnackedCritical() {
        val data = listOf("critical" to false, "critical" to true, "warning" to false, "info" to false)
        assertEquals(3, bellCount(2, data))
        assertEquals(0, bellCount(0, emptyList()))
    }
}
