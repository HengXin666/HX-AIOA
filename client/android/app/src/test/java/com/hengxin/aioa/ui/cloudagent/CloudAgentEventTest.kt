package com.hengxin.aioa.ui.cloudagent

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 云 Agent 直连事件流的新事件 (activity / typing / status, 逐字带会话与附件, 落定带内容), 消息附件, 名字为主, 折叠与跳转 path。 */
class CloudAgentEventTest {
    private fun acc(id: String, botId: String? = null) = CaAccount(id, "$id@x.com", "", "online", UNGROUPED, botId = botId)

    @Test
    fun 实时动态_输入中_状态都成忙闲() {
        assertEquals(CaEvent.Busy(null, "a1", "c1", true, "正在搜索"), parseEvent("""{"type":"activity","accountId":"a1","conversationId":"c1","busy":true,"text":"正在搜索"}"""))
        assertEquals(CaEvent.Busy(null, "a1", "s1", false, null), parseEvent("""{"type":"activity","accountId":"a1","sessionId":"s1","busy":false}"""))
        assertEquals(CaEvent.Busy("b1", null, null, true, null), parseEvent("""{"type":"typing","botId":"b1","isTyping":true}"""))
        assertEquals(CaEvent.Busy(null, "a1", null, true, null), parseEvent("""{"type":"status","accountId":"a1","status":"busy"}"""))
        assertEquals(false, (parseEvent("""{"type":"status","accountId":"a1","status":"online"}""") as CaEvent.Busy).busy)
        assertNull(parseEvent("""{"type":"approvals","accountId":"a1","pending":[]}"""))
        assertNull(parseEvent("""{"type":"activity","busy":true}"""))
    }

    @Test
    fun 逐字带会话与附件_落定带内容() {
        val at = CaMediaAt("gw", "https://c.x/ba")
        val d = parseEvent("""{"type":"message_delta","accountId":"a1","sessionId":"p1","messageId":"m1","text":"hi","media":[{"kind":"image","name":"a.png","url":"/f/1"}]}""", at) as CaEvent.Delta
        assertEquals("p1", d.projectId)
        assertEquals(listOf(CaMedia("image", "a.png", "/api/v1/cloud-agent/gateways/gw/media?accountId=a1&ref=%2Ff%2F1", null, null)), d.media)
        assertNull((parseEvent("""{"type":"message_delta","accountId":"a1","messageId":"m1","media":[{"kind":"image","name":"a.png","url":"/f/1"}]}""") as CaEvent.Delta).media.single().url)
        assertNull(d.agentId)
        val m = parseEvent("""{"type":"message","botId":"b1","message":{"id":"m2","accountId":"a1","role":"bot","text":"好了","tools":[{"name":"t","status":"completed"}],"media":[{"kind":"file","name":"r.pdf","size":10}]}}""") as CaEvent.Done
        assertEquals("assistant", m.role)
        assertEquals("好了", m.text)
        assertEquals("done", m.tools!!.single().status)
        assertEquals(10L, m.media.single().size)
        assertTrue(m.isFor(acc("a1")))
        assertTrue(CaEvent.Busy("b9", null, null, true, null).isFor(acc("a3", "b9")))
        assertFalse(CaEvent.Busy(null, null, null, true, null).isFor(acc("a3")))
        // BotArk 转发的 Hark 逐字 (#248): projectId 指会话, 全文, 最后一帧 done; 没给 done 的不算收尾
        val last = parseEvent("""{"type":"message_delta","accountId":"a1","projectId":"p1","messageId":"hark_r2","text":"你好世界","full":true,"done":true}""") as CaEvent.Delta
        assertEquals("p1", last.projectId)
        assertTrue(last.done)
        assertEquals("c1", (parseEvent("""{"type":"message_delta","accountId":"a1","conversationId":"c1","messageId":"m","text":"x"}""") as CaEvent.Delta).projectId)
        assertFalse(d.done)
        assertEquals(CaEvent.Busy(null, "a1", "p1", true, "Searching the web"), parseEvent("""{"type":"activity","accountId":"a1","projectId":"p1","busy":true,"text":"Searching the web"}"""))
        // 收尾后列表里有这条才收起临时气泡: 去前缀同 id 或正文相同, 只看最后一条自己发的之后
        val ask = CaMessage("u1", true, "问", emptyList(), 1)
        val old = CaMessage("r0", false, "好了", emptyList(), 0)
        val got = CaMessage("m9", false, "好了", emptyList(), 2)
        assertTrue(landed(listOf(ask, got), "hark_m9", "半截"))
        assertTrue(landed(listOf(ask, got), "x", " 好了 "))
        assertFalse(landed(listOf(old, ask), "x", "好了"))
        assertFalse(landed(emptyList(), "m9", ""))
        assertTrue(inSession(null, "p1"))
        assertTrue(inSession("p1", "p1"))
        assertFalse(inSession("p2", "p1"))
    }

    @Test
    fun 附件引用_签名直链_内部引用与同base走代理() {
        val at = CaMediaAt("gw", "https://c.x/ba", "a1")
        val raw = org.json.JSONArray(
            """[{"path":"harkatt://k/a.png","mimeType":"image/png","name":"a.png"},{"name":"r.pdf","path":"harkatt://k","signedUrl":"https://s3.x/r?sig=1","sizeBytes":9},""" +
                """{"name":"b","url":"https://c.x/ba/api/v1/b.png"},{"name":"c","url":"https://o.x/c.png"},{"name":"d","path":"javascript:x"}]""",
        )
        val m = upstreamMedia(raw, at)
        assertEquals("/api/v1/cloud-agent/gateways/gw/media?accountId=a1&ref=harkatt%3A%2F%2Fk%2Fa.png", m[0].url)
        assertTrue(m[0].image)
        assertEquals("https://s3.x/r?sig=1", m[1].url)
        assertEquals(9L, m[1].size)
        assertTrue(m[2].url!!.startsWith("/api/v1/cloud-agent/gateways/gw/media?accountId=a1&ref=https%3A%2F%2Fc.x%2Fba"))
        assertEquals("https://o.x/c.png", m[3].url)
        assertNull(m[4].url)
        assertNull(upstreamMedia(raw, at.copy(accountId = null))[0].url)
    }

    @Test
    fun 失败多了改慢重试() {
        assertEquals(2_000L, retryDelay(0))
        assertEquals(8_000L, retryDelay(2))
        assertEquals(60_000L, retryDelay(3))
    }

    @Test
    fun 空消息不画_附件算内容() {
        assertFalse(hasBody(CaMessage("1", false, "", listOf(CaBlock.Md("")), 0)))
        assertFalse(hasBody(CaMessage("1", false, " ", emptyList(), 0)))
        assertTrue(hasBody(CaMessage("1", false, "", emptyList(), 0, listOf(CaMedia("file", "a", null, null, null)))))
        assertTrue(hasBody(CaMessage("1", false, "", listOf(CaBlock.Tool("t", "done", null)), 0)))
        val msg = parseMessage(org.json.JSONObject("""{"id":"m","role":"assistant","text":"","media":[{"kind":"image","url":"https://a/b.png","mime":"image/png"}]}"""))
        assertTrue(msg.media.single().image)
    }

    @Test
    fun 名字为主_折叠存取_跳转path() {
        assertEquals("小号", acc("a").copy(name = "小号").label)
        assertEquals("a@x.com", acc("a").label)
        val m = mapOf("g1" to true, "ungrouped" to false)
        assertEquals(m, shutFromJson(shutToJson(m)))
        assertEquals(emptyMap(), shutFromJson("坏的"))
        assertEquals("ca.shut.gw", shutKey("gw"))
        assertEquals(CaNav("gw", "a", "p"), caNavOf(listOf("gw", "a", "p")))
        assertEquals(CaNav("gw", null, null), caNavOf(listOf("gw")))
        assertNull(caNavOf(emptyList()))
        val prev = CaLive(true, "正在想", "标题", "s1")
        assertEquals(CaLive(false, null, "标题", "s1"), busyLive(prev, CaEvent.Busy(null, "a", null, false, null)))
        assertEquals(CaLive(true, "正在想", "标题", "s2"), busyLive(prev, CaEvent.Busy(null, "a", "s2", true, null)))
    }

    @Test
    fun 会话从忙变闲或活动时间后移才重取() {
        val busy = SettleMark("k", true, 100)
        assertFalse(settledSince(null, busy), "第一次只记")
        assertTrue(settledSince(busy, SettleMark("k", false, 100)), "忙变闲")
        assertTrue(settledSince(SettleMark("k", false, 100), SettleMark("k", false, 200)), "活动时间后移")
        assertFalse(settledSince(SettleMark("k", false, 0), SettleMark("k", false, 200)), "之前没有活动时间不算")
        assertFalse(settledSince(busy, SettleMark("k2", false, 300)), "换了会话不重取")
        assertFalse(settledSince(SettleMark("k", false, 100), SettleMark("k", true, 100)), "闲变忙不重取")
    }

    @Test
    fun 落定事件认conversationId() {
        val e = parseEvent("""{"type":"message","message":{"id":"m1","accountId":"a1","conversationId":"c9","role":"bot","text":"好"}}""") as CaEvent.Done
        assertEquals("c9", e.projectId)
        assertEquals("assistant", e.role)
    }

    @Test
    fun 回复落定收起账号的忙() {
        val accounts = listOf(acc("a1", "b1"))
        assertEquals("a1", settledAccount(CaEvent.Done(null, "a1", "m1", role = "assistant"), accounts))
        assertEquals("a1", settledAccount(CaEvent.Delta("b1", null, "m1", "好", null, done = true), accounts))
        assertNull(settledAccount(CaEvent.Delta(null, "a1", "m1", "好", null), accounts))
        assertNull(settledAccount(CaEvent.Done(null, "a1", "u1", role = "user"), accounts))
        assertEquals(CaLive(false, null, "t", "p1"), idleLive(CaLive(true, "正在写", "t", "p1")))
    }
}

