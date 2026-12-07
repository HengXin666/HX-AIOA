package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 云 Agent / 本地 Agent 的用词与 @ 分组 (#399 #436), 与 Web agent-kinds.check.ts / collab.check.ts 同结果。 */
class AgentKindsTest {
    private data class C(val name: String, val kind: MentionKind)

    @Test
    fun 分组顺序_全体_云Agent_本地Agent_成员_空组去掉() {
        val list = listOf(C("小明", MentionKind.Member), C("全体成员", MentionKind.All), C("小明的助手", MentionKind.Local), C("oa_1", MentionKind.Cloud), C("阿杰", MentionKind.Member))
        val g = AgentKinds.groups(list) { it.kind }
        assertEquals(listOf("", "云 Agent", "本地 Agent", "成员"), g.map { AgentKinds.label(it.first) })
        assertEquals(listOf("小明", "阿杰"), g.last().second.map { it.name })
        assertEquals(listOf("本地 Agent", "成员"), AgentKinds.groups(list.filter { it.kind == MentionKind.Local || it.kind == MentionKind.Member }) { it.kind }.map { AgentKinds.label(it.first) })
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
