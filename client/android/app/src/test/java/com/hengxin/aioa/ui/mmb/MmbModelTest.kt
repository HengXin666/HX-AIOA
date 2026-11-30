package com.hengxin.aioa.ui.mmb

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class MmbModelTest {
    private val ok = MmbWatch(id = "w-1", title = "小米 18 Pro", kw = "小米18Pro 512")

    private fun row(title: String, p: Double?, prev: Double? = null, target: Double? = null) =
        MmbRow(ok.copy(id = title, title = title, target = target), p?.let { MmbSnap(Mmb.STATE_OK, 1, MmbOffer(it, "京东", title = title), prev = prev) })

    @Test
    fun checkMirrorsProtocol() {
        assertNull(Mmb.check(ok))
        assertEquals("名称必填, 最长 80 字", Mmb.check(ok.copy(title = "  ")))
        assertEquals("搜索词必填, 最长 80 字", Mmb.check(ok.copy(kw = "x".repeat(81))))
        assertEquals("分类不对", Mmb.check(ok.copy(cat = "car")))
        assertNull(Mmb.check(ok.copy(cat = "gpu")))
        assertEquals("价格要是非负数", Mmb.check(ok.copy(target = -1.0)))
        assertEquals("价格要是非负数", Mmb.check(ok.copy(min = Mmb.price("abc"))))
        assertEquals("最低价不能高于最高价", Mmb.check(ok.copy(min = 10.0, max = 5.0)))
        assertEquals("关键词最多 10 个, 每个最长 20 字", Mmb.check(ok.copy(must = List(11) { "a$it" })))
        assertEquals("关键词最多 10 个, 每个最长 20 字", Mmb.check(ok.copy(not = listOf("x".repeat(21)))))
    }

    @Test
    fun sortsHitsThenDropsThenTitle() {
        val rows = listOf(
            row("b", 100.0, prev = 100.0),
            row("a", 90.0, prev = 100.0),
            row("c", 50.0, prev = 100.0),
            row("d", 300.0, prev = 200.0, target = 400.0),
            row("e", null),
        )
        assertEquals(listOf("d", "c", "a", "b", "e"), Mmb.sort(rows).map { it.watch.title })
        assertEquals(Triple(5, 2, 1), Mmb.summary(rows))
    }

    @Test
    fun formats() {
        assertEquals("¥12999", Mmb.yuan(12999.0))
        assertEquals("¥19.90", Mmb.yuan(19.9))
        assertEquals(listOf("512G", "国行", "全新"), Mmb.words(" 512G,国行\uFF0C全新 "))
        assertNull(Mmb.price(" "))
        assertEquals("5 秒前", Mmb.agoText(10_000, 15_000))
        assertEquals("2 分钟后", Mmb.untilText(130_000, 10_000))
        assertTrue(Mmb.newId(1_700_000_000_000).startsWith(Mmb.ID_PREFIX))
        assertTrue(Mmb.stale(MmbRun("idle", 0, 0, at = 1), Mmb.STALE_MS + 2))
    }
}
