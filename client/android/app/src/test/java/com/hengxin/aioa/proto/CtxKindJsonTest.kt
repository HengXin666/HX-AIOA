package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/** 三种 Agent (#534): 颁发请求带种类与产品, 列表与本群在读的按种类解码, 同协议 CtxGrantCreate / CtxChatBot。 */
class CtxKindJsonTest {
    @Test
    fun 颁发请求写种类_本地Agent才写产品() {
        val local = CtxJson.createJson(CtxGrantCreate("Codex", CtxScope.Room("g1"), listOf(CtxPerm.READ), kind = AgentKind.LOCAL, product = CtxProduct.CODEX))
        assertEquals("local", local.getString("kind"))
        assertEquals("codex", local.getString("product"))
        val cloud = CtxJson.createJson(CtxGrantCreate("Hark", CtxScope.Room("g1"), listOf(CtxPerm.READ, CtxPerm.SEND), kind = AgentKind.CLOUD_USER))
        assertEquals("cloud-user", cloud.getString("kind"))
        assertFalse(cloud.has("product"))
    }

    @Test
    fun 在读的机器人按种类解码_没写按本地() {
        val body = JSONObject(
            """{"bots":[{"id":"ctx:1","name":"小明的 Hark","kind":"cloud-user","issuer":{"id":"u1","name":"小明"},"canMention":true},""" +
                """{"id":"ctx:2","name":"小红的 Codex","issuer":{"id":"u2","name":"小红"},"canMention":false}]}""",
        )
        assertEquals(listOf(AgentKind.CLOUD_USER, AgentKind.LOCAL), CtxJson.bots(body).map { it.kind })
    }
}
