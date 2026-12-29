package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 回合九态 (#2350): 与协议 turnStateOf, 服务端单测, Web rail.check.ts 读同一份样例
private val FX = JSONObject(File("../../../protocol/fixtures/turn-state/cases.json").readText())
private const val MIN = 60_000L

class TurnStateTest {
    @Test
    fun 共用样例逐条相同() {
        val now = FX.getLong("now")
        val cases = FX.getJSONArray("cases")
        val seen = mutableMapOf<String, Int>()
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val want = TurnView.parse(c.getJSONObject("out"))
            assertEquals(want, TurnState.of(TurnRow.parse(c.getJSONObject("row")), TurnFacts.parse(c.optJSONObject("facts")), now), c.getString("name"))
            seen[want.state] = (seen[want.state] ?: 0) + 1
        }
        for (s in TurnState.LABEL.keys) assertTrue((seen[s] ?: 0) >= 2, "$s 至少 2 例")
    }

    @Test
    fun 状态字与阈值同协议() {
        assertEquals(listOf("排队中", "收到", "工作中", "回复中", "已完成", "等人", "疑似掉线", "掉线", "出错"), TurnState.LABEL.values.toList(), "同协议 TURN_LABEL")
        assertEquals(2 * MIN, TurnState.VERIFY_MS)
        assertEquals(31 * MIN, TurnState.OFFLINE_MS)
        assertEquals("掉线", CtxWork.of(CtxWork(CtxWork.WORKING, due = 1L), 1L).label, "到截止翻成掉线")
        assertEquals("回复中", CtxWork.parse(JSONObject("{\"state\":\"working\",\"turn\":\"replying\"}"))!!.label)
        assertNull(CtxWork.parse(JSONObject("{\"state\":\"working\",\"turn\":\"x\"}"))!!.turn, "认不出的九态不要, 按 state 写")
        assertEquals("甲, 丙 收到 · 乙 回复中", PresenceLine.of(listOf("ctx:a" to "甲", "ctx:b" to "乙", "ctx:c" to "丙"), emptyList(), mapOf("ctx:a" to CtxWork(CtxWork.WORKING, turn = TurnState.DELIVERED), "ctx:b" to CtxWork(CtxWork.WORKING, turn = TurnState.REPLYING), "ctx:c" to CtxWork(CtxWork.WORKING, turn = TurnState.DELIVERED)), 0L))
    }
}
