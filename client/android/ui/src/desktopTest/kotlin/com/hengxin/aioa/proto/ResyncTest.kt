package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// #2403 安卓跟进 Web 实时: 补帧宽限 (同 Web reconnect.check 的 ResyncGrace 一段), 在线状态到点重画, 换网探活, 问不清 确认中 的解码与状态字
class ResyncTest {
    private class FakeClock {
        var pending: Pair<Long, () -> Unit>? = null
        val later: (Long, () -> Unit) -> Any = { ms, fn -> (ms to fn).also { pending = it } }
        val cancel: (Any) -> Unit = { if (pending === it) pending = null }
    }

    @Test
    fun 新连接补帧宽限() {
        val clock = FakeClock()
        val dropped = mutableListOf<List<String>>()
        val g = ResyncGrace({ dropped += it }, clock.later, clock.cancel)
        g.start(emptyList())
        assertNull(clock.pending, "断线前什么都没有: 不起定时器")
        g.start(listOf("100008", "100009", "100010"))
        assertEquals(ResyncGrace.GRACE_MS, clock.pending?.first, "welcome 后宽限 3 秒再清")
        assertTrue(dropped.isEmpty(), "不当场清 (补帧前卡上不闪 已回复)")
        g.heard("100008")
        g.heard("100010")
        assertEquals(listOf("100009"), g.waiting(), "补到的不清")
        clock.pending!!.second()
        assertEquals(listOf(listOf("100009")), dropped, "宽限到点只清没补到的群 (断线期间停下的 Agent 不一直挂着)")
        g.start(listOf("a"))
        g.start(listOf("b"))
        assertEquals(listOf("b"), g.waiting(), "又断又连: 以最新一次 welcome 为准")
        g.stop()
        assertNull(clock.pending, "停掉撤定时器")
        assertTrue(g.waiting().isEmpty(), "停掉不再清")
    }

    @Test
    fun 在线状态到点的时刻() {
        val now = 1_000_000L
        val e = { until: Long, w: CtxWork? -> PresenceEntry("ctx:a", "A", until, w) }
        assertNull(PresenceClock.next(emptyList(), now), "没人: 不排")
        assertNull(PresenceClock.next(listOf(e(0L, CtxWork(CtxWork.WORKING))), now), "不过期又没截止 (盯梢中): 只靠走字")
        assertEquals(now + 5_000, PresenceClock.next(listOf(e(now + 60_000, CtxWork(CtxWork.WORKING, due = now + 5_000))), now), "等回调的截止比过期早: 到截止当场翻超时")
        assertEquals(now + 60_000, PresenceClock.next(listOf(e(now + 60_000, CtxWork(CtxWork.WORKING, due = now - 1))), now), "截止已过 (已翻过): 看过期")
        assertEquals(now + 60_000, PresenceClock.next(listOf(e(now + 60_000, CtxWork(CtxWork.FAILED, "x", due = now + 5_000))), now), "已出错的截止不算")
        assertEquals(now + 1, PresenceClock.next(listOf(e(now + 9, null), e(now + 1, null)), now), "取最早的")
    }

    @Test
    fun 换网探活只在同一网络地址变了() {
        assertFalse(NetRecheck.changed(null, setOf("10.0.0.2/24")), "注册回调时先报一次: 不探")
        assertFalse(NetRecheck.changed(setOf("10.0.0.2/24"), setOf("10.0.0.2/24")), "地址没变: 不探")
        assertTrue(NetRecheck.changed(setOf("10.0.0.2/24"), setOf("10.0.0.7/24")), "换了地址: 探活")
    }

    @Test
    fun 问不清写确认中() {
        val w = CtxWork.parse(JSONObject("""{"state":"working","turn":"replying","unsure":true}"""))!!
        assertTrue(w.unsure)
        assertEquals("确认中", w.label, "同协议 ctxWorkLabel: 问不清写 TURN_UNSURE_LABEL")
        assertFalse(CtxWork.parse(JSONObject("""{"state":"working"}"""))!!.unsure, "老服务端不带")
        assertEquals("掉线", CtxWork.of(w.copy(due = 5L), 5L).label, "过了截止翻掉线, 不再写确认中")
        assertEquals("Hark 确认中", PresenceLine.of(listOf("ctx:h" to "Hark"), emptyList(), mapOf("ctx:h" to w), 0L), "群顶状态行同 Web")
        assertEquals(listOf("Hark 确认中"), PresenceLine.rail(listOf("ctx:h" to "Hark"), mapOf("ctx:h" to w), 0L).map { it.text }, "仍是工作中一类, 进工作轨")
        assertEquals(31L * 60_000L, TurnFacts.parse(JSONObject("""{"unsure":1860000}""")).unsure)
        assertEquals(TurnState.OFFLINE_MS, TurnState.UNSURE_CAP_MS)
    }
}
