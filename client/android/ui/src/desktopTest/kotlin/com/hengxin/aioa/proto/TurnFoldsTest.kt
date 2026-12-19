package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// #827: 同一 Agent 已结束的回合卡只留最新一张, 用例照服务端 server/test/turn-fold-todo.test.ts (协议 turnFolds / turnFoldLine)
private fun card(state: String, title: String) = MsgCard(state, emptyList(), MsgCardFace(title, state, "muted", 1, null, emptyList(), at = 1))

class TurnFoldsTest {
    @Test
    fun 每个Agent只收起最新一张之前已结束的回合() {
        val f = TurnFold.of(
            listOf(
                TurnFoldItem(1, "a", card("done", "甲")),
                TurnFoldItem(2, "b", card("done", "乙")),
                TurnFoldItem(3, "a", card("going", "丙")),
                TurnFoldItem(4, "a", card("error", "丁")),
                TurnFoldItem(5, "x", null),
            ),
        )
        assertEquals(setOf(1L), f.hidden)
        assertEquals(mapOf(4L to listOf(1L)), f.under)
        assertEquals(mapOf(1L to 4L), f.owner)
    }

    @Test
    fun 没有旧的已结束回合时什么都不收() {
        assertTrue(TurnFold.of(listOf(TurnFoldItem(1, "a", card("done", "甲")))).hidden.isEmpty())
        // 没有 face 的聚合卡不算回合卡
        assertTrue(TurnFold.of(listOf(TurnFoldItem(1, "a", MsgCard("done", emptyList())), TurnFoldItem(2, "a", card("done", "乙")))).hidden.isEmpty())
    }

    @Test
    fun 收起那行写个数与最近两个标题() {
        assertEquals("更早 3 个回合 · 丙, 乙 …", TurnFold.line(listOf("甲", "乙", "丙")))
        assertEquals("更早 1 个回合 · 甲", TurnFold.line(listOf("甲")))
    }
}
