package com.hengxin.aioa.kit

import kotlin.test.Test
import kotlin.test.assertEquals

// #1667: Agent 看板行换真名并一人一行, 口径同 Web bot-who.check.ts
class BotWhoTest {
    private fun row(id: String, label: String, state: String = "quiet", last: Long = 1, ms: Long = 0, segs: List<Pair<Long, Long>> = emptyList(), step: String = "") =
        BotRow(id, label, "", "", state, 1, step, "", 0, false, last, ms, segs)

    @Test
    fun 换真名并合并同一人() {
        val who = mapOf("t23" to OvWho("g1", "前端开发-衡昀"))
        val out = botsByPerson(
            listOf(
                row("t23:", "agent-23", "idle", ms = 60_000, segs = listOf(10L to 20L)),
                row("tn:", "neko-pm", ms = 120_000, segs = listOf(1L to 2L)),
                row("ext:ctx:g7", "NeKo-PM", "working", last = 9, step = "1/2"),
                row("tl:", LAZY_SYNC),
                row("tx:", "agent-36"),
            ),
            who,
        )
        assertEquals(listOf("前端开发-衡昀", "NeKo-PM", LAZY_SYNC_NAME, "agent-36"), out.map { it.label })
        val neko = out[1]
        assertEquals(listOf<Any>("working", 2, 120_000L, "1/2", 9L), listOf<Any>(neko.state, neko.sessions, neko.todayMs, neko.step, neko.last))
        assertEquals(listOf(10L to 20L), out[0].segs)
    }

    @Test
    fun 老令牌没有who照旧显示身份名() {
        assertEquals("agent-23", botsByPerson(listOf(row("t23:", "agent-23")), emptyMap()).single().label)
    }
}
