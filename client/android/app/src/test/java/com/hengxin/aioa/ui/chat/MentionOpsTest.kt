package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.MentionKind
import com.hengxin.aioa.proto.Mentions
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** @ 选择与提醒 (#131 #133) 和标签 (#135) 的纯运算。 */
class MentionOpsTest {
    private val agent = ChatAgent("k1", "oa_1", emptyList(), 0, null, 1, false, sourceId = "agent:src")
    private val members = listOf(RoomMember("me", "me", "我", ROLE_OWNER), RoomMember("u2", "xm", "小明", ROLE_MEMBER))

    private fun meta(kind: String? = null) = ChatMeta("c", "群", null, false, 0, null, listOf(agent), 0, role = ROLE_OWNER, members = 2, kind = kind)

    @Test
    fun 群里先全体再Agent再真人_不含自己() {
        val list = MentionOps.candidates(meta(), members, "me")
        assertEquals(listOf(Mentions.ALL, "agent:k1", "u2"), list.map { it.token })
        assertEquals(listOf(MentionKind.All, MentionKind.Cloud, MentionKind.Member), list.map { it.kind })
        assertEquals("云 Agent · 群主接入", list[1].sub)
    }

    // #661: @ 候选与成员栏同一批; 只读的只在成员栏 (标只读), 没接入的两处都不进候选
    @Test
    fun 候选与成员栏同一批() {
        val by = com.hengxin.aioa.proto.CtxIssuer("u1", "恒心")
        val bots = listOf(
            com.hengxin.aioa.proto.CtxChatBot("ctx:a", "Hark", by, true, com.hengxin.aioa.proto.AgentKind.CLOUD_USER),
            com.hengxin.aioa.proto.CtxChatBot("ctx:b", "Codex", by, false, com.hengxin.aioa.proto.AgentKind.LOCAL),
            com.hengxin.aioa.proto.CtxChatBot("ctx:c", "Gemini", by, false, com.hengxin.aioa.proto.AgentKind.LOCAL, joined = false),
        )
        assertEquals(listOf("ctx:a"), com.hengxin.aioa.ui.ctx.botTargets(bots).map { it.token })
        assertEquals("云 Agent · 恒心 接入", com.hengxin.aioa.ui.ctx.botTargets(bots)[0].sub)
        val room = com.hengxin.aioa.proto.CtxRoomBots(bots, com.hengxin.aioa.proto.AgentFeatured(emptyList(), emptyList()), listOf(com.hengxin.aioa.proto.CtxPollAgent("构建机器人", "agent:k1")))
        val rail = com.hengxin.aioa.ui.ctx.railAgents(room, setOf("构建机器人"), emptySet())
        assertEquals(listOf("构建机器人", "Hark", "Codex", "Gemini"), rail.map { it.name })
        assertEquals(listOf(null, null, "只读", null), rail.map { it.tag })
        assertEquals(com.hengxin.aioa.proto.RailState.ONLINE, rail[0].state)
        assertTrue(rail[0].poll)
    }

    @Test
    fun 引用候选外的Agent按消息上盖的种类分组() {
        assertEquals(MentionKind.Local, quoteTarget("ctx:g1", "小明的助手", "ctx:g1", "local").kind)
        assertEquals(MentionKind.Cloud, quoteTarget("ctx:g2", "小明的 Hark", "ctx:g2", "cloud-user").kind)
        assertEquals(MentionKind.Agent, quoteTarget("ctx:g3", "老周的助手", "ctx:g3").kind, "没盖种类进 Agent 组, 不冒充本地")
        assertEquals(MentionKind.Cloud, quoteTarget("agent:k9", "oa_9", "src9").kind)
        assertTrue(quoteTarget("ctx:g3", "老周的助手", "ctx:g3").agent)
    }

    @Test
    fun 单聊没有全体与Agent() {
        assertEquals(listOf("u2"), MentionOps.candidates(meta(KIND_DM), members, "me").map { it.token })
    }

    @Test
    fun 查询词与发送记号() {
        assertEquals("o", MentionOps.query("你好 @o"))
        assertEquals("", MentionOps.query("@"))
        assertNull(MentionOps.query("a@b c"))
        assertNull(MentionOps.query("mail a@b"))
        val picked = MentionOps.candidates(meta(), members, "me")
        assertEquals(listOf("agent:k1"), MentionOps.tokens("@oa_1 看下", picked))
    }

    @Test
    fun 被at才提醒() {
        assertTrue(Mentions.hits(listOf("u2"), "u2"))
        assertTrue(Mentions.hits(listOf(Mentions.ALL), null))
        assertFalse(Mentions.hits(listOf("agent:k1"), "u2"))
    }

    @Test
    fun 标签可以多个_整体设置() {
        val t = TagOps.assign(mapOf("工作" to listOf("a"), "家人" to listOf("b")), "a", setOf("家人", "新"))
        assertEquals(listOf("家人", "新"), TagOps.of(t, "a"))
        assertEquals(emptyList<String>(), t["工作"])
        assertNull(TagOps.add(t, "工作"))
    }
}
