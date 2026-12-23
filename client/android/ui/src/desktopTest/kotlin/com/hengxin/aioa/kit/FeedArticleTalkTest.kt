package com.hengxin.aioa.kit

import com.hengxin.aioa.ui.feed.FeedItem
import com.hengxin.aioa.ui.feed.feedTalkBody
import com.hengxin.aioa.ui.feed.feedTalkOutgoing
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals

/** 群里聊这条 (#896, 同 Web Talk / quoteLine): 列表去掉引用行; 一批多篇时发出去第一行带 "> 标题"。 */
class FeedArticleTalkTest {
    private val e = FeedItem(
        key = "a", title = "Glance 2.0", url = null, site = null, kind = "oss", status = null, summary = null,
        todo = null, until = null, heat = null, links = emptyList(), source = "开源雷达", ts = 0, seq = 1,
    )

    @Test fun 列表去掉引用行() {
        assertEquals("好用\n第二行", feedTalkBody("> Glance 2.0\n好用\n第二行"))
        assertEquals("没有引用", feedTalkBody("没有引用"))
    }

    @Test fun 单篇原样多篇带标题() {
        assertEquals("好用", feedTalkOutgoing(e, " 好用 ", single = true))
        assertEquals("> Glance 2.0\n好用", feedTalkOutgoing(e, "好用", single = false))
    }
}
