package com.hengxin.aioa.ui.pview

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.json.JSONObject

// 插槽 chat.message (#1311): 按锚点 (消息 seq) 拆界面, 样例是 server/test/todo-list-view.test.ts 出的真界面 (protocol/fixtures/plugin-view/todo-list.json 的 chips)
class MessageSlotTest {
    private val chips = PvJson.view(JSONObject(File("../../../protocol/fixtures/plugin-view/todo-list.json").readText()).getJSONObject("chips"))

    @Test
    fun splitsByAnchor() {
        val at = anchoredNodes(chips)
        assertEquals(listOf("42", "57"), at.keys.toList())
        assertTrue(at.values.all { it.isNotEmpty() })
        assertEquals(emptyMap(), anchoredNodes(null))
    }

    @Test
    fun partsPerMessage() {
        val m = SlotMount("chips", SLOT_CHAT_MESSAGE, "a.todo", "chips", "消息生出的待办")
        val bad = m.copy(id = "bad", error = "界面不合法")
        val q = slotQuery(SLOT_CHAT_MESSAGE, mapOf(SLOT_CTX_PATH to slotChatPath("g1")))
        val parts = messageParts(listOf(m, bad), q) { chips }
        assertEquals(listOf("chips"), parts[42].map { it.key })
        assertEquals(q, parts[42].single().query)
        assertTrue(parts[1].isEmpty())
        assertEquals("chat/g1", slotChatPath("g1"))
    }
}
