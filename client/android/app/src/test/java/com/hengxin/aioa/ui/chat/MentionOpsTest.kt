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
        assertEquals("云 Agent · 定时巡群 · 定时收 @ · 群主接入", list[1].sub)
    }

    // #1382: 成员没有 meta.agents (keyId 不下发), 定时巡群照样进候选, 记号写 agentsrc:<sourceId> 由服务端换
    @Test
    fun 成员候选用只读名单列出定时巡群() {
        val member = ChatMeta("c", "群", null, false, 0, null, emptyList(), 0, role = ROLE_MEMBER, members = 2)
        val polls = listOf(com.hengxin.aioa.proto.CtxPollAgent("构建机器人", "agent:src", taskTitle = "盯显卡价格"))
        val list = MentionOps.candidates(member, members, "u2", polls)
        assertEquals(listOf(Mentions.ALL, "agentsrc:agent:src", "me"), list.map { it.token })
        assertEquals(MentionKind.Cloud, list[1].kind)
        assertEquals("构建机器人", list[1].label)
        assertEquals("云 Agent · 定时巡群 · 即时收 @ · 群主接入", list[1].sub)
        // 群主有 meta.agents 时仍用 keyId, 不看名单
        assertEquals("agent:k1", MentionOps.candidates(meta(), members, "me", polls)[1].token)
    }

    // #752: 接了网关账号 (有账号与对话) 的定时巡群 @ 马上转给它, 同协议 pollAtNote; 投递状态也查 agent:
    @Test
    fun 定时巡群接了网关账号写马上转() {
        val live = agent.copy(target = com.hengxin.aioa.proto.CtxGrantTarget("gw", "a1", "acc", "p1"))
        assertEquals("云 Agent · 定时巡群 · 即时收 @ · 群主接入", MentionOps.agentTarget(live).sub)
        assertEquals("云 Agent · 定时巡群 · 定时收 @ · 群主接入", MentionOps.agentTarget(agent.copy(target = com.hengxin.aioa.proto.CtxGrantTarget("gw", "a1", "acc"))).sub)
        assertEquals(listOf("ctx:a", "agent:k1"), com.hengxin.aioa.proto.MentionDeliveries.tracked(listOf("ctx:a", "agent:k1", "u2", Mentions.ALL)))
    }

    // #754: 右栏定时巡群标与候选同一说法 (不再写读写); 临时窗口说 @ 转进了哪个任务对话, 同协议 pollChatNote
    @Test
    fun 定时巡群右栏标与临时窗口说明() {
        val room = com.hengxin.aioa.proto.CtxRoomBots(emptyList(), com.hengxin.aioa.proto.AgentFeatured(emptyList(), emptyList()), listOf(com.hengxin.aioa.proto.CtxPollAgent("构建机器人", "agent:k1", taskTitle = "盯显卡价格")))
        assertEquals("群主 接入 · 云 Agent · 定时巡群 · 即时收 @", com.hengxin.aioa.ui.ctx.railAgents(room, emptySet(), emptySet())[0].sub)
        assertEquals("已转进它的「关于盯显卡价格的任务」对话, 它会在群里回复。", com.hengxin.aioa.proto.MentionDeliveries.pollNote("盯显卡价格", true))
        assertEquals("群里 @ 它的消息会马上转进它的「关于盯显卡价格的任务」对话, 它在群里回复。", com.hengxin.aioa.proto.MentionDeliveries.pollNote("盯显卡价格", false))
    }

    // #661: @ 候选与成员栏同一批; 只读的只在成员栏 (标只读), 没接入的两处都不进候选; #672: 两处都标模式
    @Test
    fun 候选与成员栏同一批() {
        val by = com.hengxin.aioa.proto.CtxIssuer("u1", "恒心")
        val bots = listOf(
            com.hengxin.aioa.proto.CtxChatBot("ctx:a", "Hark", by, true, com.hengxin.aioa.proto.AgentKind.CLOUD_USER, mode = "bridge"),
            com.hengxin.aioa.proto.CtxChatBot("ctx:b", "Codex", by, false, com.hengxin.aioa.proto.AgentKind.LOCAL),
            com.hengxin.aioa.proto.CtxChatBot("ctx:c", "Gemini", by, false, com.hengxin.aioa.proto.AgentKind.LOCAL, joined = false),
        )
        assertEquals(listOf("ctx:a"), com.hengxin.aioa.ui.ctx.botTargets(bots).map { it.token })
        assertEquals("云 Agent · 桥接 · 恒心 接入", com.hengxin.aioa.ui.ctx.botTargets(bots)[0].sub)
        val room = com.hengxin.aioa.proto.CtxRoomBots(bots, com.hengxin.aioa.proto.AgentFeatured(emptyList(), emptyList()), listOf(com.hengxin.aioa.proto.CtxPollAgent("构建机器人", "agent:k1")))
        val rail = com.hengxin.aioa.ui.ctx.railAgents(room, setOf("构建机器人"), emptySet())
        assertEquals(listOf("构建机器人", "Hark", "Codex", "Gemini"), rail.map { it.name })
        // 次行统一 "接入人 · 类型 · 触发方式" (#877 盲审, 切点 ui.chat.agents.line), 状态只在行尾胶囊
        assertEquals(listOf("群主 接入 · 云 Agent · 定时巡群 · 定时收 @", "恒心 接入 · 云 Agent · 桥接", "恒心 接入 · 本地 Agent · 只读", "恒心 接入 · 本地 Agent"), rail.map { it.sub })
        assertEquals("我 接入 · 云 Agent · 桥接", com.hengxin.aioa.ui.ctx.railAgents(room, emptySet(), emptySet(), me = "u1")[1].sub)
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

    // #661 评审: 不在候选里的名字不成 @ 实体, 发送时也不当作 @ 了谁
    @Test
    fun 候选外的名字不成实体() {
        val cands = listOf(MentionTarget("ctx:c1", "Claude Code", "本地 Agent · 小明 接入", MentionKind.Local))
        val text = "请 @Hark 2 和 @Claude Code 看下 "
        assertEquals(listOf("@Claude Code"), MentionOps.tags(text, emptyList(), cands))
        assertEquals(listOf("ctx:c1"), MentionOps.typed(text, cands).map { it.token })
        assertEquals(emptyList<String>(), MentionOps.tags("请 @Hark 2 看下 ", emptyList(), cands))
        assertEquals(emptyList<MentionTarget>(), MentionOps.typed("请 @Hark 2 看下 ", cands))
        assertNull(MentionOps.dropTag("请 @Hark 2 看下", "请 @Hark  看下", MentionOps.tags("请 @Hark 2 看下", emptyList(), cands)))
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
        // #801: 任意位置打 @ 都弹, 紧跟中文与标点, 连续 @ 第二个人, 全角
        assertEquals("", MentionOps.query("你好@"))
        assertEquals("o", MentionOps.query("@小明 和@o"))
        assertEquals("", MentionOps.query("你好，@"))
        assertEquals("", MentionOps.query("问＠"))
        val picked = MentionOps.candidates(meta(), members, "me")
        assertEquals(listOf("agent:k1"), MentionOps.tokens("@oa_1 看下", picked))
        // #528: @小明的助手 不算 @小明 (后面得是空白或结尾)
        val ming = listOf(MentionTarget("u1", "小明", ""), MentionTarget("u9", "小明的助手", ""))
        assertEquals(listOf("u9"), MentionOps.tokens("@小明的助手 看下", ming))
        assertEquals(listOf("u1"), MentionOps.tokens("看下 @小明", ming))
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

    @Test
    fun 正文at只亮名字那段_紧跟中文_序号_全角_标点_英文词界() {
        val names = listOf("Hark 2", "Heng_Xin", "Hark", "小明")
        fun at(s: String) = s.take(com.hengxin.aioa.kit.mentionAt(s, 0, names))
        assertEquals("@Heng_Xin", at("@Heng_Xin验收"))
        assertEquals("@Heng_Xin#2", at("@Heng_Xin#2验收"))
        assertEquals("@Heng_Xin#2", at("@Heng_Xin#2 验收"))
        assertEquals("@Heng_Xin", at("@Heng_Xin #1781"))
        assertEquals("@Heng_Xin", at("@Heng_Xin#1781"))
        assertEquals("＠Heng_Xin", at("＠Heng_Xin 看下"))
        assertEquals("@heng_xin", at("@heng_xin，好"))
        assertEquals("@Hark 2", at("@Hark 2看下"))
        assertEquals("@小明", at("@小明做完了"))
        assertEquals("", at("@Heng_Xinabc"))
        assertEquals("", at("@李四"))
    }
}
