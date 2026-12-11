package com.hengxin.aioa.proto

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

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
        assertEquals("本地 Agent · 小明的", AgentKinds.botTag(AgentKind.LOCAL, "小明"))
        assertEquals("云 Agent · 小明的", AgentKinds.botTag(AgentKind.CLOUD_USER, "小明"))
        assertEquals("Agent", AgentKinds.botTag(null, null), "认不出种类不冒充本地 (#586)")
        assertEquals("小明 颁发", AgentKinds.issuedBy("小明"))
        val bots = listOf(Triple("小明的助手", AgentKind.LOCAL, "小明"), Triple("小红的 Hark", AgentKind.CLOUD_USER, "小红"))
        assertEquals("小明的助手 (本地 Agent, 小明 颁发), 小红的 Hark (云 Agent, 小红 颁发) 在读", AgentKinds.readersLine(bots))
        assertNull(AgentKinds.readersLine(emptyList()))
    }

    // 三种 Agent (#534): 名字, tab 名, 一句话说明, 权限上限与产品逐字照协议 agent-kinds.ts / ctx.ts, 两端入口不另写文案
    private fun protocol(file: String): String {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
        return File(root, "protocol/src/v1/$file").readText()
    }

    @Test
    fun 种类表与协议同词() {
        val ts = protocol("agent-kinds.ts")
        val fam = AgentFamily.entries.joinToString(", ") { "${it.wire}: \"${it.label}\"" }
        assertTrue("AGENT_FAMILY_LABEL: Record<AgentFamily, string> = { $fam }" in ts, "AGENT_FAMILY_LABEL 与协议不一致")
        val line = AgentFamily.entries.joinToString(", ") { "${it.wire}: \"${it.line}\"" }
        assertTrue("AGENT_FAMILY_LINE: Record<AgentFamily, string> = { $line }" in ts, "AGENT_FAMILY_LINE 与协议不一致")
        val tab = CloudMode.entries.joinToString(", ") { "${it.wire}: \"${it.tab}\"" }
        assertTrue("CLOUD_MODE_TAB: Record<CloudMode, string> = { $tab }" in ts, "CLOUD_MODE_TAB 与协议不一致")
        AgentKind.entries.forEach { k ->
            val key = if ('-' in k.wire) "\"${k.wire}\"" else k.wire
            val mode = k.mode?.let { " mode: \"${it.wire}\"," }.orEmpty()
            val perms = k.perms.joinToString(", ") { "\"$it\"" }
            val row = "$key: { family: \"${k.family.wire}\",$mode label: AGENT_FAMILY_LABEL.${k.family.wire}, line: \"${k.line}\", credential: \"${if (k.token) "token" else "key"}\", perms: [$perms] }"
            assertTrue(row in ts, "AGENT_KINDS.${k.wire} 与协议不一致")
        }
        assertEquals(listOf("本地 Agent", "云 Agent · 用户触发", "云 Agent · 定时巡群"), AgentKind.entries.map { it.title })
        val products = CtxProduct.entries.joinToString(", ") { "\"${it.wire}\"" }
        assertTrue("CTX_PRODUCTS = [$products] as const" in protocol("ctx.ts"), "CtxProduct 与协议不一致")
        CtxProduct.entries.forEach { p -> assertTrue("  ${p.wire}: \"${p.title}\"," in protocol("ctx.ts"), "CTX_PRODUCT_TITLE.${p.wire} 与协议不一致") }
        assertTrue("CTX_PRODUCT_DEFAULT: CtxProduct = \"${CtxProduct.DEFAULT.wire}\"" in protocol("ctx.ts"))
        // 云 Agent 产品 (#571): 清单与名字照协议 CLOUD_PRODUCTS / CLOUD_PRODUCT_TITLE, 兜底在最后
        val cloud = CloudProduct.entries.joinToString(", ") { "\"${it.wire}\"" }
        assertTrue("CLOUD_PRODUCTS = [$cloud] as const" in protocol("ctx.ts"), "CloudProduct 与协议不一致")
        CloudProduct.entries.forEach { p -> assertTrue("  ${p.wire}: \"${p.title}\"," in protocol("ctx.ts"), "CLOUD_PRODUCT_TITLE.${p.wire} 与协议不一致") }
        assertEquals("other", CloudProduct.entries.last().wire)
    }

    @Test
    fun 群管理开关文案照协议() {
        val ts = protocol("agent-kinds.ts")
        assertTrue("CTX_TOGGLE = \"${AgentKinds.CTX_TOGGLE}\";" in ts, "CTX_TOGGLE 与协议不一致")
        val sub = AgentKinds.CTX_TOGGLE_SUB.replace(AgentKinds.LOCAL, "\${AGENT_FAMILY_LABEL.local}").replace(AgentKinds.CLOUD, "\${AGENT_FAMILY_LABEL.cloud}")
        assertTrue("CTX_TOGGLE_SUB = `$sub`;" in ts, "CTX_TOGGLE_SUB 与协议不一致")
    }

    @Test
    fun 认不出种类的外接机器人单独一组() {
        assertEquals(MentionKind.Local, AgentKinds.mentionKind(AgentKind.LOCAL))
        assertEquals(MentionKind.Cloud, AgentKinds.mentionKind(AgentKind.CLOUD_USER))
        assertEquals(MentionKind.Agent, AgentKinds.mentionKind(null))
        val g = groups(list + C("ctx:9", "老周的助手", MentionKind.Agent), null)
        assertEquals(listOf("", "云 Agent", "本地 Agent", "Agent", "成员"), g.map { it.label })
    }
}
