package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals

/** 编辑 Agent 快拨可读群 (#602): 回应乱序到达时, 状态行只看最后一次请求的回应。 */
class AutoSaveTest {
    private val start = AutoSave("旧")

    /** 依次发出 values, 返回发完的状态与每次的序号。 */
    private fun sent(vararg values: String): Pair<AutoSave<String>, List<Int>> =
        values.fold(start to emptyList()) { (s, ids), v -> s.send(v).let { it to ids + it.seq } }

    @Test
    fun staleSuccessAfterLatestKeepsLatest() {
        val (s, ids) = sent("A", "B")
        val end = s.done(ids[1], null).done(ids[0], null)
        assertEquals("B", end.saved)
        assertEquals(SaveLine.SAVED, end.line("B"))
    }

    @Test
    fun staleFailureAfterLatestShowsNoError() {
        val (s, ids) = sent("A", "B")
        assertEquals(SaveLine.SAVED, s.done(ids[1], null).done(ids[0], "网络断了").line("B"))
    }

    @Test
    fun staleResponseBeforeLatestWaitsForLatest() {
        val (s, ids) = sent("A", "B")
        val mid = s.done(ids[0], null)
        assertEquals("旧", mid.saved)
        assertEquals(SaveLine.SAVING, mid.line("B"))
        val end = mid.done(ids[1], "名称最多 32 字")
        assertEquals(SaveLine.FAILED, end.line("B"))
        assertEquals("名称最多 32 字", end.failed)
    }

    @Test
    fun switchBackToSavedSendsAgainAndShowsItsFailure() {
        val (s, ids) = sent("A")
        assertEquals("A", s.target)
        val (back, id2) = s.send("旧").let { it to it.seq }
        assertEquals(SaveLine.SAVING, back.line("旧"), "拨回原值时那次还在路上")
        assertEquals(SaveLine.SAVED, back.done(ids[0], null).done(id2, null).line("旧"))
        assertEquals(SaveLine.FAILED, back.done(ids[0], null).done(id2, "网络断了").line("旧"), "拨回原值那次失败要写出来")
    }

    @Test
    fun sameValueSentTwiceMatchesBySeq() {
        val (s, ids) = sent("A", "旧", "A")
        assertEquals(SaveLine.SAVING, s.done(ids[0], null).line("A"), "第一次的回应不算最后一次")
        assertEquals(SaveLine.FAILED, s.done(ids[0], null).done(ids[2], "网络断了").line("A"))
        assertEquals(SaveLine.SAVED, s.done(ids[0], "网络断了").done(ids[2], null).line("A"))
    }
}
