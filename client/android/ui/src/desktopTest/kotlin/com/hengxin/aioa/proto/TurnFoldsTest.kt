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
    fun 收起那行写个数_完成出错各几个_最近一回合的结果() {
        val ok = MsgCard("done", listOf(MsgCardPart.Md("做完了\n第二行"), MsgCardPart.Note(false, "补一句", ins = 9)), card("done", "甲").face)
        val bad = MsgCard("error", listOf(MsgCardPart.Note(true, "网关断开, 后面的内容没取到")), card("error", "乙").face)
        assertEquals(TurnFoldBrief("甲", "done", "做完了"), TurnFold.brief(ok))
        assertEquals("更早 2 个回合 · 完成 1, 出错 1 · 最近出错: 网关断开, 后面的内容没取到", TurnFold.line(listOf(TurnFold.brief(ok), TurnFold.brief(bad))))
        assertEquals("更早 1 个回合 · 完成 1 · 最近: 丙", TurnFold.line(listOf(TurnFold.brief(card("done", "丙")))))
        assertEquals("y".repeat(28) + "…", TurnFold.brief(MsgCard("done", listOf(MsgCardPart.Md("y".repeat(40))), card("done", "x").face)).result)
    }
}
