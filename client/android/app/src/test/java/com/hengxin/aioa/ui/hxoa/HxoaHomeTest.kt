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

    @Test
    fun newHomeHelpers() {
        assertEquals("/home/loli", parentDir("/home/loli/ai-dev/"))
        assertEquals("/", parentDir("/x"))
        assertEquals("C:\\code", parentDir("C:\\code\\app"))
        assertEquals("a1-home", homeDefault(ws("a1")))
        assertEquals("web-home", homeDefault(ws("w").copy(name = "", path = "/home/loli/web/")))
        assertTrue(homeNameOk("ai-dev-home"))
        assertFalse(homeNameOk("a/b"))
        assertFalse(homeNameOk(".."))
        assertFalse(homeNameOk(""))
        val all = listOf(ws("a1", "h1"), ws("h1"), ws("c3"))
        assertEquals("这是 a1 的 home 库", homeNote(all[1], all))
        assertEquals("连接提示同时带上 home 库 h1 的登录", homeNote(all[0], all))
        assertEquals("", homeNote(all[2], all))
    }

    @Test
    fun homeLibRules210() {
        val all = listOf(ws("p1", "l1"), ws("p2"), ws("l1").copy(homeLib = true), ws("l2").copy(homeLib = true))
        assertEquals(listOf("l1", "l2"), homeChoices(all, "p2", "hxoad/2.10.0").choices.map { it.id })
        assertTrue(homeChoices(all, "l2", "hxoad/2.10.0").choices.isEmpty(), "home 库自己不能再关联")
        assertTrue(homeChoices(listOf(ws("a"), ws("b")), "a", "hxoad/2.10.0").choices.isEmpty(), "2.10.0 没登记过的不能选")
        assertEquals(listOf("b"), homeChoices(listOf(ws("a"), ws("b")), "a", "hxoad/2.9.0").choices.map { it.id }, "2.9.0 照旧规则")
        val (projects, libs) = splitHome(all)
        assertEquals(listOf("p1", "p2"), projects.map { it.id })
        assertEquals(listOf("l1", "l2"), libs.map { it.id })
        assertEquals("home: l1", homeTag(all[0], all))
        assertEquals("home 库 · 1 个项目", homeTag(all[2], all))
        assertEquals("home 库", homeTag(all[3], all))
        assertEquals(null, homeTag(all[1], all))
    }
}
