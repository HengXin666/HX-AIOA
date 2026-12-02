package com.hengxin.aioa.link

import com.hengxin.aioa.proto.EventAction
import com.hengxin.aioa.proto.NoticeAct
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 插件通知卡 (#223): 本机提醒存盘再读回不丢按钮, 插件群名解出渠道, 只留带插件动作的按钮进消息库。 */
class NoticeCardTest {
    private val stop = EventAction("stop", "结束行程", "danger", null, NoticeAct("hengxin666.metro", "main", """{"id":"r1"}"""))
    private val note = EventAction("note", "备注", null, null, NoticeAct("hengxin666.metro", "main", null, "写一句"))
    private val link = EventAction("buy", "去买", null, "https://a.com", null)

    @Test
    fun 存盘读回一致() {
        val card = NoticeCard("e1", 5, "8:30 出发", "带伞", "地铁通勤", "hengxin666.metro", null, "https://x", null, listOf(stop, note, link))
        assertEquals(card, NoticeCard.parse(card.toJson()))
    }

    @Test
    fun 消息库只留插件动作() {
        val raw = NoticeCard.actsJson(listOf(stop, link, note))!!
        assertEquals(listOf(stop, note), NoticeCard.parseActs(raw))
        assertNull(NoticeCard.actsJson(listOf(link)))
        assertEquals(emptyList(), NoticeCard.parseActs("坏的"))
    }
}
