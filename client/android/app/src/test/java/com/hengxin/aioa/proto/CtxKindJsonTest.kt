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
    fun 在读的机器人按种类解码_按产品推导_认不出是null() {
        val body = JSONObject(
            """{"bots":[{"id":"ctx:1","name":"小明的 Hark","kind":"cloud-user","issuer":{"id":"u1","name":"小明"},"canMention":true},""" +
                """{"id":"ctx:2","name":"小红的 Codex","product":"codex","issuer":{"id":"u2","name":"小红"},"canMention":false},""" +
                """{"id":"ctx:3","name":"老周的助手","issuer":{"id":"u3","name":"老周"},"canMention":true}]}""",
        )
        val bots = CtxJson.bots(body)
        assertEquals(listOf(AgentKind.CLOUD_USER, AgentKind.LOCAL, null), bots.map { it.kind })
        assertEquals("Agent", AgentKinds.botTag(bots[2].kind, null), "没种类也没产品显示 Agent, 不冒充本地 (#586)")
    }

    @Test
    fun 在读回应缺featured时按协议默认() {
        // #603: 新版 App 连旧服务端时不能只剩 其他
        assertEquals(AgentFeatured.DEFAULT, CtxJson.featured(JSONObject("""{"bots":[]}""")))
        assertEquals(AgentFeatured(listOf("gemini"), emptyList()), CtxJson.featured(JSONObject("""{"bots":[],"featured":{"local":["gemini"],"cloud":[]}}""")))
    }

    @Test
    fun 定时巡群名单只解出展示字段_缺字段为空() {
        val body = JSONObject("""{"bots":[],"polls":[{"name":"Codex 早报","sourceId":"src_codex","product":"codex"},{"name":"待办","sourceId":"src_todo","plugin":"hengxin666.todo"},{"sourceId":"x"},{"name":"无来源"}]}""")
        assertEquals(listOf(CtxPollAgent("Codex 早报", "src_codex", "codex"), CtxPollAgent("待办", "src_todo", plugin = "hengxin666.todo"), CtxPollAgent("无来源", "")), CtxJson.polls(body), "没名字的跳过, 没来源为空 (#601)")
        assertEquals(emptyList(), CtxJson.polls(JSONObject("""{"bots":[]}""")), "旧服务端没有 polls 时为空")
    }

    @Test
    fun 在读的Agent带进度卡与此刻进度_缺了为空() {
        val body = JSONObject(
            """{"bots":[{"id":"ctx:1","name":"Codex","issuer":{"id":"u1","name":"恒心"},"canMention":true,""" +
                """"card":{"issue":789,"title":"安卓对齐","agent":"Codex","state":"working","step":{"done":1,"total":4},"at":5}},""" +
                """{"id":"ctx:2","name":"Hark","issuer":{"id":"u1","name":"恒心"},"canMention":true,"progress":{"state":"working","step":{"done":0,"total":3,"title":"读 issue"},"at":6}},""" +
                """{"id":"ctx:3","name":"旧","issuer":{"id":"u1","name":"恒心"},"canMention":true,"card":{"issue":1}}]}""",
        )
        val bots = CtxJson.bots(body)
        assertEquals(789, bots[0].card?.issue)
        assertEquals(ProgressStep(0, 3, "读 issue"), bots[1].progress?.step)
        assertEquals(null to null, bots[2].card to bots[2].progress, "卡缺 agent 与状态当没有, 旧服务端不给也为空")
    }
}
