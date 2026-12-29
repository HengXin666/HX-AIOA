package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 管理弹层的权限编辑 (#882): 允许集同协议 permsAllowed, 非空才能存, 记录说明按增删写。 */
class CtxPermsEditTest {
    @Test fun 允许集按种类() {
        assertEquals(listOf("read", "listen", "send", "dispatch", "register", "provision", "skills"), CtxPermsEdit.allowed(AgentKind.CLOUD_USER, listOf("read")))
        assertEquals(listOf("read", "send"), CtxPermsEdit.allowed(AgentKind.CLOUD_POLL, listOf("read")))
        // 认不出种类只给现有的
        assertEquals(listOf("read", "send"), CtxPermsEdit.allowed(null, listOf("send", "read")))
    }

    @Test fun 勾选按允许集排序且不越界() {
        val all = CtxPermsEdit.allowed(AgentKind.LOCAL, emptyList())
        assertEquals(listOf("read", "send"), CtxPermsEdit.toggle(listOf("send"), "read", all))
        assertEquals(listOf("send"), CtxPermsEdit.toggle(listOf("read", "send"), "read", all))
        assertEquals(listOf("read"), CtxPermsEdit.toggle(listOf("read"), "dispatch", listOf("read", "send")))
    }

    @Test fun 非空才能存且要有改动() {
        assertEquals(CtxPermsEdit.EMPTY, CtxPermsEdit.error(emptyList()))
        assertNull(CtxPermsEdit.error(listOf("read")))
        assertFalse(CtxPermsEdit.canSave(emptyList(), listOf("read"), busy = false))
        assertFalse(CtxPermsEdit.canSave(listOf("send", "read"), listOf("read", "send"), busy = false))
        assertFalse(CtxPermsEdit.canSave(listOf("read"), listOf("read", "send"), busy = true))
        assertTrue(CtxPermsEdit.canSave(listOf("read"), listOf("read", "send"), busy = false))
    }

    @Test fun 记录说明与排序() {
        assertEquals("加上 发消息, 去掉 调度网关 Agent", CtxPermsEdit.change(listOf("read", "dispatch"), listOf("read", "send")))
        assertEquals("去掉 发消息", CtxPermsEdit.change(listOf("read", "send"), listOf("read")))
        val a = PermsLogRow("恒心", 1, listOf("read"), listOf("read", "send"))
        val b = PermsLogRow("恒心", 2, listOf("read", "send"), listOf("read"))
        assertEquals(listOf(b, a), CtxPermsEdit.newestFirst(listOf(a, b)))
        assertTrue(CtxPermsEdit.meta(a).startsWith("恒心 · "))
        assertTrue(CtxPermsEdit.meta(a).endsWith("现为 读消息、发消息"))
    }
}
