package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// @ 投递状态 (#661): 解码与文字照协议 ctx.ts 的 MENTION_STATE_LABEL / mentionStatusLine
class MentionDeliveryTest {
    private val proto = File("../../../protocol/src/v1/ctx.ts").readText()

    @Test fun 状态文字与协议逐字一致() {
        MentionState.entries.forEach { s -> assertTrue("${s.wire}: \"${s.label}\"" in proto, s.wire) }
    }

    @Test fun 失败带原因_其余只写状态() {
        val items = MentionDeliveries.parse(
            JSONObject("""{"items":[{"id":"ctx:a","name":"Hark 2","state":"failed","reason":"它只读群消息, 不收 @"},{"id":"ctx:b","name":"Claude Code","state":"waiting","reason":"它现在没在听, 上线后会收到"},{"id":"ctx:c","state":"bogus"}]}"""),
        )
        assertEquals(listOf("送达失败: 它只读群消息, 不收 @", "等它来取"), items.map { it.line })
        assertEquals("Hark 2", items[0].name)
    }

    @Test fun 还会变的只有等它来取与已转发() {
        assertTrue(MentionDeliveries.pending(MentionDelivery("ctx:a", "a", MentionState.WAITING)))
        assertTrue(MentionDeliveries.pending(MentionDelivery("ctx:a", "a", MentionState.FORWARDED)), "已转发等回复也会变 (#672)")
        assertEquals(false, MentionDeliveries.pending(MentionDelivery("ctx:a", "a", MentionState.DELIVERED)))
        assertTrue("d.state === \"waiting\" || d.state === \"forwarded\"" in proto, "同协议 mentionPending")
    }

    @Test fun 成员栏状态_没接入优先() {
        assertEquals(RailState.NOT_JOINED, MentionDeliveries.rail(joined = false, busy = true, online = true))
        assertEquals(RailState.BUSY, MentionDeliveries.rail(joined = true, busy = true, online = true))
        assertEquals(RailState.ONLINE, MentionDeliveries.rail(joined = true, busy = false, online = true))
        assertEquals(RailState.OFFLINE, MentionDeliveries.rail(joined = true, busy = false, online = false))
    }

    @Test fun 临时对话说明与协议逐字一致_失败时不写() {
        listOf(MentionDeliveries.NO_GROUP_AT, MentionDeliveries.GATEWAY_CHAT, MentionDeliveries.GROUP_CHAT, MentionDeliveries.ASK_IN_GROUP).forEach { assertTrue("\"$it\"" in proto, it) }
        assertEquals(MentionDeliveries.NO_GROUP_AT, MentionDeliveries.note(canMention = false, target = false, failed = false))
        assertEquals(MentionDeliveries.GATEWAY_CHAT, MentionDeliveries.note(canMention = true, target = true, failed = false), "桥接 (#672)")
        assertEquals(MentionDeliveries.GROUP_CHAT + MentionDeliveries.ASK_IN_GROUP, MentionDeliveries.note(canMention = true, target = false, failed = false))
        assertEquals("", MentionDeliveries.note(canMention = true, target = false, failed = true))
        assertEquals("", MentionDeliveries.note(canMention = false, target = true, failed = true))
    }

    @Test fun 回显群消息与协议一致_过长截断() {
        assertTrue("MENTION_ECHO = \"${MentionDeliveries.ECHO}\"" in proto)
        assertTrue("MENTION_ECHO_MAX = ${MentionDeliveries.ECHO_MAX};" in proto)
        assertEquals("你在群里 @ 它说的: @Grok 看下 截图", MentionDeliveries.echo("@Grok 看下\n截图 "))
        assertEquals(MentionDeliveries.ECHO.length + 2 + MentionDeliveries.ECHO_MAX + 1, MentionDeliveries.echo("字".repeat(200)).length)
    }

    @Test fun 次行写网关账号_同名不重复() {
        assertEquals("云 Agent · HX 接入 · 网关账号 Grok 主力号", MentionDeliveries.sub("云 Agent · HX 接入", "Grok 主力号", "Grok"))
        assertEquals("云 Agent · HX 接入", MentionDeliveries.sub("云 Agent · HX 接入", "Grok", "Grok"))
    }

    @Test fun 具名切点与协议一致() {
        assertTrue("POINT_MENTION_CANDIDATES = \"${MentionGroups.POINT}\"" in proto)
        assertTrue("POINT_MESSAGE_MENTION = \"${com.hengxin.aioa.kit.POINT_MESSAGE_MENTION}\"" in proto)
    }

    // #2605: 急停或预算拦下的给 重发, 文案与协议 ctx-reconnect.ts 逐字一致
    @Test fun 拦下的可重发_文案同协议() {
        val rc = File("../../../protocol/src/v1/ctx-reconnect.ts").readText()
        assertTrue("RESEND_ACTION = \"${MentionDelivery.RESEND_ACTION}\"" in rc)
        assertTrue("RESEND_PAUSED = \"${MentionDelivery.RESEND_PAUSED}\"" in rc)
        assertTrue("PATH_CTX_GRANT_RESEND = `\${PATH_CTX_GRANT}/resend`" in rc)
        assertTrue("\"${MentionDelivery.RESEND}\"" in proto, "同协议 MentionDelivery.retry")
        val items = MentionDeliveries.parse(JSONObject("""{"items":[{"id":"ctx:a","name":"云助手","state":"paused","reason":"派活已暂停","retry":"resend"},{"id":"ctx:b","name":"Hark","state":"failed","reason":"议题预算用完","retry":"resend"},{"id":"ctx:c","name":"Grok","state":"failed","reason":"x","retry":"relink"}]}"""))
        assertEquals(listOf(true, true, false), items.map { it.resendable })
        assertEquals(listOf(false, false, true), items.map { it.relinkable })
    }

    // #752: 定时巡群 (agent:) 也查投递状态
    @Test fun 只查外接Agent与定时巡群的at() = assertEquals(listOf("ctx:1", "agent:k"), MentionDeliveries.tracked(listOf("u1", "ctx:1", "agent:k", "all")))
}
