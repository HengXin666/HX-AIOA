package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * 进行中的回合卡 (#22166): 同 Web `client/web/src/core/live-turns.check.ts` 的各条, 外加主人定的 "首段插 1 行定位置" 后的原地合并:
 * 对上已加载那一行时画在那一行的位置, 那一行落定 (rev 新, 卡不在进行中, 撤回) 后以 ev 为准; 对不上的画在最后。
 */
class LiveTurnsTest {
    private val g = "1001"
    private val src = "ctx:g_hark"

    // ev 用 id 代替 (App 里是 Envelope)
    private fun card(id: String, dk: String, ts: Long, topic: Long? = null, rev: Long = 0, metric: Boolean = false) =
        LiveCard(LiveTurns.keyOf(src, dk)!!, id, ts, rev, topic, metric, id)

    private var map: Map<String, List<LiveCard<String>>> = emptyMap()
    private fun turn(turns: List<LiveCard<String>>, full: Boolean = false, ch: String = g) {
        map = LiveTurns.applyTo(map, ch) { LiveTurns.apply(it, turns, full) }
    }
    private fun gone(keys: List<String>, ch: String = g) {
        map = LiveTurns.applyTo(map, ch) { LiveTurns.gone(it, keys) }
    }
    private fun shownTail(rows: List<LiveRow> = emptyList(), topic: Long? = null) = LiveTurns.plan(map[g], rows, topic).tail.map { it.ev }

    @Test fun key与路径() {
        assertEquals("ctx:g_hark|bridge:10", LiveTurns.keyOf(src, "bridge:10"))
        assertNull(LiveTurns.keyOf(src, null))
        assertNull(LiveTurns.keyOf(src, ""))
        assertNull(LiveTurns.keyOf(null, "bridge:10"))
        assertEquals("api/v1/chats/1001/turns", LiveTurns.path(g))
        assertEquals(listOf("api/v1/chats", "1001", "turns"), LiveTurns.segments(g))
    }

    @Test fun 开张替换拆卡落定与整份() {
        // 开张: 「正在…」卡画在群流最后
        turn(listOf(card("e1", "bridge:10", 100)))
        assertEquals(listOf("e1"), shownTail())
        // 同 key 整张替换, 不重复
        turn(listOf(card("e1", "bridge:10", 100)))
        assertEquals(1, map[g]!!.size)
        // 一回合拆出第二张, 按开张时间排
        turn(listOf(card("e2", "bridge:10#2", 101)))
        assertEquals(listOf("e1", "e2"), shownTail())
        // 落定: 同 key 的那一行到了且已落定, ev 为准, 临时卡不画 (turn_gone 晚到或丢了也不重复)
        val settled = LiveRow("e1", LiveTurns.keyOf(src, "bridge:10"), rev = 58, settled = true)
        assertEquals(listOf("e2"), shownTail(listOf(settled)))
        assertTrue(LiveTurns.plan(map[g], listOf(settled)).inPlace.isEmpty())
        // 同 id 也算 (本机库读出来的行没有去重键)
        assertEquals(listOf("e2"), shownTail(listOf(settled.copy(key = null))))
        gone(listOf(LiveTurns.keyOf(src, "bridge:10")!!))
        assertEquals(1, map[g]!!.size)
        // 刷新 / 连上: 整份替换
        turn(listOf(card("e3", "bridge:11", 200)), full = true)
        assertEquals(listOf("e3"), map[g]!!.map { it.ev })
        // 空的整份清掉这个群
        turn(emptyList(), full = true)
        assertFalse(map.containsKey(g))
    }

    @Test fun 首段插的那一行原地顶替直到落定() {
        turn(listOf(card("e1", "bridge:10", 100), card("e2", "bridge:10#2", 101)))
        val rows = listOf(
            LiveRow("m9", null),
            // 首段插进 ev 的那一行 (同 id 同去重键), 还在进行中
            LiveRow("e1", LiveTurns.keyOf(src, "bridge:10")),
            LiveRow("m11", null),
        )
        val p = LiveTurns.plan(map[g], rows)
        assertEquals(setOf(1), p.inPlace.keys)
        assertEquals("e1", p.inPlace[1]!!.ev)
        // 拆出的 #2 还没有 ev 行, 在最后
        assertEquals(listOf("e2"), p.tail.map { it.ev })
        // 只对上 id (本机库读出的行) 也原地
        assertEquals(setOf(1), LiveTurns.plan(map[g], listOf(rows[0], LiveRow("e1", null), rows[2])).inPlace.keys)
        // 那一行原地落定记了 rev (比卡新): 以 ev 为准
        assertTrue(LiveTurns.plan(map[g], listOf(rows[0], rows[1].copy(rev = 57), rows[2])).inPlace.isEmpty())
        // 卡带的 rev 不比那一行旧: 仍画卡
        turn(listOf(card("e1", "bridge:10", 100, rev = 57)))
        assertEquals(setOf(1), LiveTurns.plan(map[g], listOf(rows[0], rows[1].copy(rev = 57), rows[2])).inPlace.keys)
        // 撤回或卡已不在进行中: 以 ev 为准
        assertTrue(LiveTurns.plan(map[g], listOf(rows[0], rows[1].copy(settled = true), rows[2])).inPlace.isEmpty())
    }

    @Test fun 议题与指标() {
        // 发进议题的回合卡不在群流画, 只在那个议题里
        turn(listOf(card("e4", "bridge:12", 300, topic = 7)))
        assertEquals(emptyList(), shownTail())
        assertEquals(listOf("e4"), shownTail(topic = 7))
        assertEquals(emptyList(), shownTail(topic = 8))
        // 议题里已插的那一行原地
        assertEquals(setOf(0), LiveTurns.plan(map[g], listOf(LiveRow("e4", LiveTurns.keyOf(src, "bridge:12"))), 7).inPlace.keys)
        // 指标类不画
        turn(listOf(card("e5", "bridge:13", 400, metric = true)), full = true)
        assertEquals(emptyList(), shownTail())
        assertTrue(LiveTurns.plan<String>(null, emptyList()).empty)
    }

    @Test fun 群各自独立() {
        turn(listOf(card("e1", "bridge:10", 100)))
        turn(listOf(card("x1", "bridge:20", 100)), ch = "2002")
        gone(listOf(LiveTurns.keyOf(src, "bridge:20")!!), ch = "2002")
        assertFalse(map.containsKey("2002"))
        assertEquals(listOf("e1"), map[g]!!.map { it.ev })
    }
}
