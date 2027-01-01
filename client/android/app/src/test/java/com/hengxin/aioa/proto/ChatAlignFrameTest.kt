package com.hengxin.aioa.proto

import com.hengxin.aioa.ui.chat.chatsHead
import com.hengxin.aioa.ui.chat.parseChat
import com.hengxin.aioa.ui.chat.parseChats
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 群聊对齐安卓部分: welcome.trunc (#531) 与 GET /chats 的未读基线 (#529) 解码 */
class ChatAlignFrameTest {
    @Test
    fun welcome带trunc_旧服务端不带为假() {
        assertTrue(assertIs<ServerFrame.Welcome>(Frames.parse("""{"t":"welcome","head":9,"v":1,"trunc":true}""")).trunc)
        assertFalse(assertIs<ServerFrame.Welcome>(Frames.parse("""{"t":"welcome","head":9,"v":1}""")).trunc)
    }

    @Test
    fun 会话列表带未读基线与head() {
        val body = JSONObject("""{"head":120,"chats":[{"channel":"1001","read":100,"unread":7,"mention":true,"unreadAt":101},{"channel":"1002","read":5}]}""")
        val metas = parseChats(body)
        assertEquals(120, chatsHead(body))
        assertEquals(7, metas.getValue("1001").unread)
        assertTrue(metas.getValue("1001").mention)
        assertEquals(101L, metas.getValue("1001").unreadAt)
        assertNull(metas.getValue("1002").unread)
        assertEquals(0, chatsHead(JSONObject("""{"chats":[]}""")))
        assertNull(parseChat(JSONObject("""{"channel":"1003"}"""))?.unread)
    }
}
