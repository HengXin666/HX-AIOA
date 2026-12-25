package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.ui.Tab
import com.hengxin.aioa.ui.homeSelected
import com.hengxin.aioa.ui.homeTabs
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PluginContribTest {
    @Test
    fun commandRunPicksOneAndRejectsUnsafe() {
        assertEquals(CommandRun.Call("api/v1/github/sync"), commandRun("/api/v1/github/sync", null, null))
        assertNull(commandRun("/other/x", null, null))
        assertNull(commandRun("/api/../admin", null, null))
        assertEquals(CommandRun.Open("https://example.com"), commandRun(null, "https://example.com", null))
        assertNull(commandRun(null, "javascript:alert(1)", null))
        assertNull(commandRun(null, "http://example.com", null), "与服务端一致只认 https")
        assertEquals(CommandRun.Send("同步一下"), commandRun(null, null, " 同步一下 "))
        assertNull(commandRun(null, null, "  "))
        assertNull(commandRun(null, null, null))
        assertEquals(CommandRun.Share("area"), commandRun(null, null, null, " area "))
    }

    @Test
    fun pluginChannelUsesSlot() {
        // 改过 id 的插件沿用旧 id 的群: 待办插件的群是 plugin-<旧 id> (id 从协议生成, ProtoIds)
        assertEquals("plugin-" + com.hengxin.aioa.proto.ProtoIds.TODO_LEGACY_ID, pluginChannel(com.hengxin.aioa.Constants.TODO_PLUGIN))
        assertEquals("plugin-acme.x", pluginChannel("acme.x"))
    }

    @Test
    fun chatStyleDefaultsWhenUnknown() {
        assertEquals(ChatStyle.DEFAULT, ChatStyle.of(null, null, null, null))
        assertEquals(ChatStyle.DEFAULT, ChatStyle.of("cozy", "filled", true, "relative"))
        assertEquals(ChatStyle(compact = true, flat = true, avatar = false, absolute = true), ChatStyle.of("compact", "flat", false, "absolute"))
    }

    @Test
    fun absoluteTimeIsMonthDayHourMinute() {
        val cal = Calendar.getInstance(TimeZone.getDefault()).apply { clear(); set(2026, Calendar.MARCH, 7, 9, 5) }
        assertEquals("03/07 09:05", absoluteTime(cal.timeInMillis, Locale.CHINA))
    }

    @Test
    fun numberTextAndParse() {
        assertEquals("3", numberText(3.0))
        assertEquals("2.5", numberText(2.5))
        assertEquals(42L, parseNumber(" 42 "))
        assertEquals(1.5, parseNumber("1.5"))
        assertNull(parseNumber("abc"))
        assertNull(parseNumber("NaN"))
    }

    // widgets 由服务端落成插件工作台 (id 带冒号): 顶部标签, 置顶与选中都按整串 id 认
    @Test
    fun widgetsSpaceIdWithColon() {
        val s = Space("widgets:hengxin666.x", "X 组件", origin = "plugin:hengxin666.x", tab = "none")
        val tabs = homeTabs(listOf(s), 0)
        val t = tabs.first { it.id == s.id }
        assertEquals("plugin:hengxin666.x", t.plugin)
        assertFalse(t.pinned)
        assertTrue(homeTabs(listOf(s), 0, pins = mapOf(s.id to true)).first { it.id == s.id }.pinned)
        assertEquals(s.id, homeSelected(Tab.OVERVIEW, s.id, listOf(s)))
    }
}
