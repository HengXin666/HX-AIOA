package com.hengxin.aioa.proto

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 接入弹窗的名称与高级设置 (#586), 与 Web connect.check.ts 同输入同结果; 表与协议 agent-connect.ts 逐字核对。 */
class AgentConnectTest {
    private fun protocol(file: String): String {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
        return File(root, "protocol/src/v1/$file").readText()
    }

    @Test
    fun 默认名是产品名_避开重名() {
        assertEquals("Hark", AgentConnect.baseName(AgentKind.CLOUD_USER, CloudProduct.HARK))
        assertEquals("Codex", AgentConnect.baseName(AgentKind.LOCAL, CtxProduct.CODEX))
        assertEquals("本地 Agent", AgentConnect.baseName(AgentKind.LOCAL, CtxProduct.OTHER))
        assertEquals("Hark", AgentConnect.defaultName("Hark", emptyList()))
        assertEquals("Hark 3", AgentConnect.defaultName("Hark", listOf("Hark", "Hark 2")))
        assertEquals("Hark 2", AgentConnect.defaultName("Hark", listOf(" Hark ")))
        assertEquals(listOf("Hark", "巡群", "Codex"), AgentConnect.taken(listOf("Hark"), listOf("巡群"), listOf("Codex" to 2L, "旧的" to 0L), 1L))
    }

    @Test
    fun 名称非空且不超过上限() {
        assertEquals("", AgentConnect.nameError("Hark"))
        assertEquals(AgentConnect.NAME_EMPTY, AgentConnect.nameError("  "))
        assertEquals(AgentConnect.NAME_LONG, AgentConnect.nameError("字".repeat(AgentConnect.NAME_MAX + 1)))
        assertEquals("", AgentConnect.nameError("字".repeat(AgentConnect.NAME_MAX)))
    }

    @Test
    fun 高级设置的默认值_摘要与请求() {
        assertEquals(listOf("perms", "mention", "ttl"), AgentConnect.options(AgentKind.LOCAL).map { it.id })
        assertEquals(listOf("mode"), AgentConnect.options(AgentKind.CLOUD_POLL).map { it.id })
        assertEquals(listOf("read", "listen", "send"), AgentConnect.values(AgentKind.CLOUD_USER, mapOf("perms" to emptyList())).getValue("perms"))
        assertEquals(listOf("self"), AgentConnect.values(AgentKind.LOCAL, mapOf("mention" to listOf("x"))).getValue("mention"))
        assertEquals("权限 读消息 被 @ 时开工 发消息 · 谁能 @ 它 只有我 · 有效期 默认", AgentConnect.summary(AgentKind.LOCAL))
        assertEquals(AgentConnect.TokenAsk("Codex", listOf("read", "listen", "send"), "self", null), AgentConnect.tokenAsk(AgentKind.LOCAL, " Codex "))
        val ask = AgentConnect.tokenAsk(AgentKind.CLOUD_USER, "Hark 2", mapOf("perms" to listOf("send", "read"), "mention" to listOf("all"), "ttl" to listOf("7")))
        assertEquals(AgentConnect.TokenAsk("Hark 2", listOf("read", "send"), "all", 7), ask)
        assertEquals(AgentConnect.PollAsk("早报", "push", "整理帖子"), AgentConnect.pollAsk("早报", " 整理帖子 ", mapOf("mode" to listOf("push"))))
    }

    @Test
    fun 种类从数据推导_不兜底本地() {
        assertEquals(AgentKind.CLOUD_USER, AgentKinds.tokenKindOf("local", "hark"))
        assertEquals(AgentKind.LOCAL, AgentKinds.tokenKindOf(null, "codex"))
        assertEquals(AgentKind.LOCAL, AgentKinds.tokenKindOf("local", "other"))
        assertNull(AgentKinds.tokenKindOf(null, null))
        assertEquals(AgentKind.CLOUD_POLL, AgentKinds.sourceKind("agent", null))
        assertEquals(AgentKind.CLOUD_USER, AgentKinds.sourceKind("ctx", "cloud-user"))
        assertNull(AgentKinds.sourceKind("ctx", null))
        assertEquals("Agent", AgentKinds.botTag(null, null))
        assertEquals("云 Agent · 小明的", AgentKinds.botTag(AgentKinds.sourceKind("ctx", "cloud-user"), "小明"))
    }

    @Test
    fun 表与协议同词() {
        val ts = protocol("agent-connect.ts")
        assertTrue("AGENT_NAME_MAX = ${AgentConnect.NAME_MAX};" in ts)
        assertTrue("AGENT_NAME_EMPTY = \"${AgentConnect.NAME_EMPTY}\"" in ts)
        assertTrue("CONNECT_ADVANCED = \"${AgentConnect.ADVANCED}\"" in ts)
        assertTrue("TTL_FOLLOW = \"${AgentConnect.TTL_FOLLOW}\"" in ts)
        fun rec(m: Map<String, String>) = m.entries.joinToString(", ") { "${it.key}: \"${it.value}\"" }
        assertTrue("CTX_PERM_LABEL: Record<CtxPerm, string> = { ${rec(AgentConnect.PERM_LABEL)} }" in ts, "CTX_PERM_LABEL 与协议不一致")
        assertTrue("CTX_MENTION_LABEL: Record<CtxMentionMode, string> = { ${rec(AgentConnect.MENTION_LABEL)} }" in ts, "CTX_MENTION_LABEL 与协议不一致")
        assertTrue("AGENT_MODE_LABEL: Record<AgentMode, string> = { ${rec(AgentConnect.MODE_LABEL)} }" in ts, "AGENT_MODE_LABEL 与协议不一致")
        AgentKind.entries.flatMap { AgentConnect.options(it) }.distinctBy { it.id }.forEach { o -> assertTrue("id: \"${o.id}\", label: \"${o.label}\", multi: ${o.multi}" in ts, "选项 ${o.id} 与协议不一致") }
        assertTrue("TTL_DAYS = [1, 7, 30, 90, CTX_TTL_MAX_DAYS]" in ts && AgentConnect.options(AgentKind.LOCAL)[2].choices.last().first == "365")
        assertTrue("AGENT_UNKNOWN_LABEL = \"${AgentKinds.UNKNOWN}\"" in protocol("agent-kinds.ts"))
        assertTrue("AGENT_SOURCE_TYPE = \"${AgentKinds.SOURCE_AGENT}\"" in protocol("agent-kinds.ts"))
        assertTrue("CTX_SOURCE_TYPE = \"${AgentKinds.SOURCE_CTX}\"" in protocol("ctx.ts"))
    }
}
