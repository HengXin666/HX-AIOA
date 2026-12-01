package com.hengxin.aioa.ui.hxoa

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class HxoaHomeTest {
    private fun ws(id: String, home: String? = null) = HxoaWs(id, id, "/x/$id", false, true, true, null, 0, emptyList(), home)

    @Test
    fun versionGate() {
        assertTrue(hxoaAtLeast("hxoad/2.9.0", HXOA_HOME_SINCE))
        assertTrue(hxoaAtLeast("hxoad/2.10.1", HXOA_HOME_SINCE))
        assertFalse(hxoaAtLeast("hxoad/2.8.1", HXOA_HOME_SINCE))
        assertFalse(hxoaAtLeast("", HXOA_HOME_SINCE), "读不出版本当作不支持")
    }

    @Test
    fun choicesFollowHxoaRules() {
        val all = listOf(ws("a1", "h1"), ws("b2"), ws("h1"), ws("c3"))
        assertEquals(listOf("h1", "c3"), homeChoices(all, "b2").choices.map { it.id }, "不含自己和已关联 home 库的")
        val h = homeChoices(all, "h1")
        assertEquals(listOf("a1"), h.usedBy.map { it.id })
        assertTrue(h.choices.isEmpty(), "被当 home 库的不能再关联")
        assertEquals(listOf("b2", "h1", "c3"), homeChoices(all, "a1").choices.map { it.id }, "已关联的可以换")
    }
}
