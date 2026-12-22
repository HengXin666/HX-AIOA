package com.hengxin.aioa.data

import com.hengxin.aioa.proto.ServerFrame
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReplaceLiveTest {
    private fun msg(seq: Long, text: String, id: String? = "turn-1", deleted: String? = null) =
        ServerFrame.Msg(seq = seq, ts = seq, src = "Agent", text = text, cid = null, id = id, deleted = deleted)

    @Test fun 同id同seq的直播帧原地换内容_顺序不变() {
        val list = mutableListOf(msg(1, "a", id = "x"), msg(2, "步骤 1"), msg(3, "b", id = "y"))
        assertTrue(list.replaceLive(msg(2, "步骤 2")))
        assertEquals(listOf(1L, 2L, 3L), list.map { it.seq })
        assertEquals("步骤 2", list[1].text)
    }

    @Test fun 没有id或seq不同或是墓碑都不换() {
        val list = mutableListOf(msg(2, "步骤 1"))
        assertFalse(list.replaceLive(msg(2, "无 id", id = null)))
        assertFalse(list.replaceLive(msg(3, "新 seq")))
        assertFalse(list.replaceLive(msg(2, "撤回", deleted = "recall")))
        assertFalse(list.replaceLive(msg(2, "别的 id", id = "other")))
        assertEquals("步骤 1", list.single().text)
    }
}
