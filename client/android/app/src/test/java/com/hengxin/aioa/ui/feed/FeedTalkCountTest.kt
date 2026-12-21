package com.hengxin.aioa.ui.feed

import com.hengxin.aioa.proto.MsgRef
import com.hengxin.aioa.proto.ServerFrame
import kotlin.test.Test
import kotlin.test.assertEquals

/** 文章行的 "群里 N 条" (#896, 同 Web talkOf): 引用推送那条且没撤回; 一批多条时只算第一行带 "> 标题" 的。 */
class FeedTalkCountTest {
    private fun item(key: String, title: String, seq: Long) = FeedItem(
        key = key, title = title, url = null, site = null, kind = "oss", status = null, summary = null,
        todo = null, until = null, heat = null, links = emptyList(), source = "开源雷达", ts = 0, seq = seq,
    )
    private fun reply(seq: Long, to: Long, text: String, deleted: String? = null) =
        ServerFrame.Msg(seq, seq, "user:u1", text, null, reply = MsgRef(to, "agent:feed", ""), deleted = deleted)

    @Test fun 单条推送数引用它的消息且不算撤回() {
        val a = item("a", "Glance 2.0", 100)
        val msgs = listOf(reply(101, 100, "不错"), reply(102, 100, "同意"), reply(103, 100, "撤了", deleted = "u1"), ServerFrame.Msg(104, 104, "user:u1", "无关", null))
        assertEquals(mapOf("a" to 2), feedTalkCounts(msgs, listOf(a)))
    }

    @Test fun 一批多条只算带标题引用行的() {
        val a = item("a", "Glance 2.0", 200)
        val b = item("b", "长文排版", 200)
        val msgs = listOf(reply(201, 200, "> Glance 2.0\n好用"), reply(202, 200, "> 长文排版\n看完了"), reply(203, 200, "> 长文排版\n+1"), reply(204, 200, "没写引用"))
        assertEquals(mapOf("a" to 1, "b" to 2), feedTalkCounts(msgs, listOf(a, b)))
    }

    @Test fun 列出聊这篇的消息按先后() {
        val a = item("a", "Glance 2.0", 300)
        val msgs = listOf(reply(303, 300, "后"), reply(301, 300, "先"), reply(302, 300, "撤", deleted = "u1"))
        assertEquals(listOf("先", "后"), feedTalkOf(msgs, listOf(a)).getValue("a").map { it.text })
    }

    @Test fun 没人聊是零() = assertEquals(mapOf("a" to 0), feedTalkCounts(emptyList(), listOf(item("a", "x", 1))))

    @Test fun 计数文案() = assertEquals("群里 3 条", feedTalkText(3))
}
