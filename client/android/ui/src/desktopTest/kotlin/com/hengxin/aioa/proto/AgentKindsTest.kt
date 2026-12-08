package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 云 Agent / 本地 Agent 的用词与 @ 分组 (#399 #436), 与 Web agent-kinds.check.ts / collab.check.ts 同输入同结果。 */
class AgentKindsTest {
    private data class C(val id: String, val name: String, val kind: MentionKind)

    private val list = listOf(
        C("u_xm", "小明", MentionKind.Member), C("all", "全体成员", MentionKind.All), C("ctx:1", "小明的助手", MentionKind.Local),
        C("agent:k1", "oa_1", MentionKind.Cloud), C("u_xh", "小红", MentionKind.Member), C("u_zy", "张宇", MentionKind.Member),
    )
    private val ws = listOf(WsMembers("w:novice", "新手村", setOf("u_xm", "u_xh")), WsMembers("w:hxoa", "HX-OA", setOf("u_xm")))
    private fun groups(items: List<C>, w: List<WsMembers>?) = MentionGroups.of(items, { it.kind }, { it.id }, w)

    @Test
    fun 分组顺序_全体_云Agent_本地Agent_各工作区_其他成员() {
        val g = groups(list, ws)
        assertEquals(listOf("", "云 Agent", "本地 Agent", "新手村", "HX-OA", "其他成员"), g.map { it.label })
        assertEquals(listOf("全体成员"), g[0].items.map { it.name })
        assertEquals(2, g.flatMap { it.items }.count { it.id == "u_xm" })
        assertEquals(g.size, g.map { it.key }.toSet().size)
        assertEquals(listOf("张宇"), g.last().items.map { it.name })
    }

    @Test
    fun 空组去掉_工作区没读到时成员一组() {
        assertEquals(listOf("本地 Agent", "新手村", "HX-OA"), groups(list.filter { "小明" in it.name }, ws).map { it.label })
        assertEquals(listOf("", "云 Agent", "本地 Agent", "成员"), groups(list, null).map { it.label })
        assertEquals(listOf("", "云 Agent", "本地 Agent", "成员"), groups(list, emptyList()).map { it.label })
    }

    @Test
    fun 每组最多六个() {
        val many = (1..9).map { C("u$it", "人$it", MentionKind.Member) }
        assertEquals(6, groups(many, null).single().items.size)
    }

    @Test
    fun 消息标与在读行带颁发人() {
        assertEquals("本地 Agent · 小明的", AgentKinds.localTag("小明"))
        assertEquals("本地 Agent", AgentKinds.localTag(null))
        assertEquals("小明 颁发", AgentKinds.issuedBy("小明"))
        assertEquals("小明的助手 (本地 Agent, 小明 颁发), 小红的 Codex (本地 Agent, 小红 颁发) 在读", AgentKinds.readersLine(listOf("小明的助手" to "小明", "小红的 Codex" to "小红")))
        assertNull(AgentKinds.readersLine(emptyList()))
    }

    @Test
    fun 我的本地Agent说明_只列我颁发的() {
        val bots = listOf("小明的助手" to "u_xm", "小红的 Codex" to "u_xh")
        assertEquals("我的本地 Agent", AgentKinds.MY_LOCAL)
        assertEquals("小明的助手 在读这个群", AgentKinds.myLine(bots, "u_xm"))
        assertEquals("颁发外接令牌, 让 Codex, Claude Code 读这个群, 被 @ 时回帖", AgentKinds.myLine(bots, "u_other"))
        assertEquals("颁发外接令牌, 让 Codex, Claude Code 读这个群, 被 @ 时回帖", AgentKinds.myLine(bots, null))
    }
}
