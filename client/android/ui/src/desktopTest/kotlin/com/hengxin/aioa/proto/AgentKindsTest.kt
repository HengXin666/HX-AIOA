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
    private fun groups(items: List<C>) = MentionGroups.of(items, { it.kind }, { it.id })

    // #661: 只列本群, 三段 全体 / Agent / 群成员, 不按工作区分; 本地 Agent 也在 Agent 段, 段名不叫云 Agent
    @Test
    fun 分组只有全体_Agent_群成员() {
        val g = groups(list)
        assertEquals(listOf("", "Agent", "群成员"), g.map { it.label })
        assertTrue("MENTION_AGENTS_LABEL = \"${MentionGroups.AGENTS}\";" in protocol("ctx.ts"), "Agent 段名与协议不一致")
        assertEquals(listOf("全体成员"), g[0].items.map { it.name })
        assertEquals(listOf("oa_1", "小明的助手"), g[1].items.map { it.name })
        assertEquals(g.size, g.map { it.key }.toSet().size)
    }

    @Test
    fun 重复的成员只出现一次() {
        val g = groups(list + C("u_xm", "小明", MentionKind.Member))
        assertEquals(1, g.flatMap { it.items }.count { it.id == "u_xm" })
        assertEquals(listOf("小明", "小红", "张宇"), g.last().items.map { it.name })
    }

    @Test
    fun 空组去掉() {
        assertEquals(listOf("Agent", "群成员"), groups(list.filter { "小明" in it.name }).map { it.label })
    }

    @Test
    fun 每组最多六个() {
        val many = (1..9).map { C("u$it", "人$it", MentionKind.Member) }
        assertEquals(6, groups(many).single().items.size)
    }

    @Test
    fun 消息标与在读行带颁发人() {
        assertEquals("本地 Agent · 小明 接入", AgentKinds.botTag(AgentKind.LOCAL, "小明"))
        assertEquals("云 Agent · 小明 接入", AgentKinds.botTag(AgentKind.CLOUD_USER, "小明"))
        assertEquals("Agent", AgentKinds.botTag(null, null), "认不出种类不冒充本地 (#586)")
        assertEquals("小明 接入", AgentKinds.issuedBy("小明"))
        val bots = listOf(Triple("小明的助手", AgentKind.LOCAL, "小明"), Triple("小红的 Hark", AgentKind.CLOUD_USER, "小红"))
        assertEquals("小明的助手 (本地 Agent, 小明 接入), 小红的 Hark (云 Agent, 小红 接入) 在读", AgentKinds.readersLine(bots))
        assertNull(AgentKinds.readersLine(emptyList()))
        assertEquals("小明的助手 (议题 #3, 本地 Agent, 小明 接入) 在读", AgentKinds.readersLine(bots.take(1), listOf(3L)), "议题范围的写出议题号 (#844, 同 Web)")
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
        // 种类能力 (#1144): 拿群密钥, 接网关账号, 接工作区照协议 AGENT_KIND_CAPS, 页面与接入表只读这些字段
        AgentKind.entries.forEach { k ->
            val key = if ('-' in k.wire) "\"${k.wire}\"" else k.wire
            val caps = "$key: { family: \"${k.family.wire}\", key: ${k.key}, scoped: ${!k.key}, bridged: ${k.bridged}, workspace: ${k.workspace}"
            assertTrue(caps in ts, "AGENT_KIND_CAPS.${k.wire} 与协议不一致")
        }
        AgentFamily.entries.forEach { f -> CloudMode.entries.forEach { m -> assertEquals(f, AgentKind.of(f, m).family) } }
        assertEquals(AgentKind.CLOUD_POLL, AgentKind.cloud(CloudMode.POLL))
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
        // Agent 管理弹层的两个开关 (#641 #710)
        assertTrue("CTX_ARCHIVE = \"${AgentKinds.ARCHIVE}\";" in ts, "CTX_ARCHIVE 与协议不一致")
        assertTrue("CTX_ARCHIVE_SUB = \"${AgentKinds.ARCHIVE_SUB}\";" in ts, "CTX_ARCHIVE_SUB 与协议不一致")
        assertTrue("CTX_FEED = \"${AgentKinds.FEED}\";" in ts, "CTX_FEED 与协议不一致")
        assertTrue("CTX_FEED_SUB = \"${AgentKinds.FEED_SUB}\";" in ts, "CTX_FEED_SUB 与协议不一致")
        // 桥接 Agent 重置 (#811)
        assertTrue("BRIDGE_RESET = \"${AgentKinds.BRIDGE_RESET}\";" in ts, "BRIDGE_RESET 与协议不一致")
        assertTrue("BRIDGE_RESET_SUB = \"${AgentKinds.BRIDGE_RESET_SUB}\";" in ts, "BRIDGE_RESET_SUB 与协议不一致")
        assertTrue("BRIDGE_RESET_DESC = \"${AgentKinds.BRIDGE_RESET_DESC}\";" in ts, "BRIDGE_RESET_DESC 与协议不一致")
        assertTrue("BRIDGE_RESET_DONE = \"${AgentKinds.BRIDGE_RESET_DONE}\";" in ts, "BRIDGE_RESET_DONE 与协议不一致")
        assertTrue("bridgeResetTitle = (name: string): string => `${AgentKinds.bridgeResetTitle("\${name}")}`;" in ts, "bridgeResetTitle 与协议不一致")
    }

    // @ 候选与右栏同一批 (#661, 同协议 ctxBotMentionable / ctxBotTag): 右栏 = 候选 + 只读 + 未接入, 不漏人
    @Test
    fun 候选与右栏同一批() {
        assertTrue(AgentKinds.mentionable(joined = true, canMention = true))
        assertEquals("读写", AgentKinds.railTag(joined = true, canMention = true))
        assertEquals("桥接", AgentKinds.railTag(joined = true, canMention = true, mode = "bridge"))
        assertTrue(!AgentKinds.mentionable(joined = true, canMention = false))
        assertEquals("只读", AgentKinds.railTag(joined = true, canMention = false))
        assertTrue(!AgentKinds.mentionable(joined = false, canMention = true))
        assertEquals("未接入", AgentKinds.railTag(joined = false, canMention = true))
        val ts = protocol("ctx.ts")
        val modes = AgentKinds.MODE_LABEL.entries.joinToString(", ") { "${it.key}: \"${it.value}\"" }
        assertTrue("CTX_AGENT_MODE_LABEL: Record<CtxAgentMode, string> = { $modes };" in ts, "三种模式标与协议不一致: $modes")
        assertTrue("AGENT_NOT_JOINED = \"${AgentKinds.NOT_JOINED}\";" in ts, "只读 / 未接入与协议不一致")
        assertEquals("本地 Agent · HX 接入", AgentKinds.railSub(AgentKind.LOCAL, "HX"), "成员栏次行不写模式 (#674)")
        assertTrue(AgentKinds.pollListening("构建机器人", setOf("k1", "构建机器人")))
        assertTrue(!AgentKinds.pollListening("构建机器人", setOf("Claude Code")))
    }

    @Test
    fun 认不出种类的外接机器人归入Agent段() {
        assertEquals(MentionKind.Local, AgentKinds.mentionKind(AgentKind.LOCAL))
        assertEquals(MentionKind.Cloud, AgentKinds.mentionKind(AgentKind.CLOUD_USER))
        assertEquals(MentionKind.Agent, AgentKinds.mentionKind(null))
        // #661: 不再单独成组, 和云 Agent, 本地 Agent 同在 Agent 段 (顺序 云, 外接, 本地)
        val g = groups(list + C("ctx:9", "老周的助手", MentionKind.Agent))
        assertEquals(listOf("", "Agent", "群成员"), g.map { it.label })
        assertEquals(listOf("oa_1", "老周的助手", "小明的助手"), g[1].items.map { it.name })
    }
}
