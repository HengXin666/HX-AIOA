package com.hengxin.aioa.proto

import com.hengxin.aioa.ui.groupinfo.faceBrand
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
        assertEquals(listOf("Hark", "巡群"), AgentConnect.roomNames(listOf("Hark"), listOf("巡群")), "只看本群, 我在别的群的令牌不算")
    }

    @Test
    fun 名称非空且不超过上限() {
        assertEquals("", AgentConnect.nameError("Hark"))
        assertEquals(AgentConnect.NAME_EMPTY, AgentConnect.nameError("  "))
        assertEquals(AgentConnect.NAME_LONG, AgentConnect.nameError("字".repeat(AgentConnect.NAME_MAX + 1)))
        assertEquals("", AgentConnect.nameError("字".repeat(AgentConnect.NAME_MAX)))
    }

    @Test
    fun 群里重名_去首尾空白不分大小写() {
        val room = AgentConnect.roomNames(listOf("Hark"), listOf("早报"))
        assertEquals(AgentConnect.NAME_TAKEN, AgentConnect.nameError(" hark ", room))
        assertEquals(AgentConnect.NAME_TAKEN, AgentConnect.nameError("早报", room))
        assertEquals("", AgentConnect.nameError("Hark 2", room))
        assertEquals("HARK 2", AgentConnect.defaultName("HARK", room))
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
        assertEquals("云 Agent · 小明 接入", AgentKinds.botTag(AgentKinds.sourceKind("ctx", "cloud-user"), "小明"))
    }

    @Test
    fun 同时接入工作区_只给用户触发且有映射_不带有效期_Hark只读() {
        assertTrue(ConnectWs.offers(AgentKind.CLOUD_USER, ConnectWorkspace.ONLINE) && ConnectWs.offers(AgentKind.CLOUD_USER, ConnectWorkspace.OFFLINE))
        assertTrue(!ConnectWs.offers(AgentKind.CLOUD_USER, ConnectWorkspace.NONE) && !ConnectWs.offers(AgentKind.LOCAL, ConnectWorkspace.ONLINE) && !ConnectWs.offers(AgentKind.CLOUD_POLL, ConnectWorkspace.ONLINE))
        assertEquals(listOf("perms", "mention"), AgentConnect.options(AgentKind.CLOUD_USER, CloudProduct.GROK, true).map { it.id })
        assertEquals(emptyList(), AgentConnect.options(AgentKind.CLOUD_USER, CloudProduct.HARK, true).map { it.id })
        // Hark 权限固定 (读与归档用的发): 不接工作区也不给权限与谁能 @ (#635)
        assertEquals(listOf("ttl"), AgentConnect.options(AgentKind.CLOUD_USER, CloudProduct.HARK, false).map { it.id })
        val hark = AgentConnect.tokenAsk(AgentKind.CLOUD_USER, "Hark", mapOf("mention" to listOf("all")), CloudProduct.HARK, false)
        assertEquals(listOf("read", "send") to "self", hark.perms to hark.mention)
        assertEquals("权限 读消息 被 @ 时开工 发消息 · 谁能 @ 它 只有我", AgentConnect.summary(AgentKind.CLOUD_USER, emptyMap(), CloudProduct.GROK, true))
        val grok = AgentConnect.tokenAsk(AgentKind.CLOUD_USER, "Grok", mapOf("ttl" to listOf("7")), CloudProduct.GROK, true)
        assertEquals(AgentConnect.TokenAsk("Grok", listOf("read", "listen", "send"), "self", null, true), grok)
        assertEquals(listOf("read", "send"), AgentConnect.tokenAsk(AgentKind.CLOUD_USER, "Hark", mapOf("perms" to listOf("send", "read")), CloudProduct.HARK, true).perms)
        assertEquals(false, AgentConnect.tokenAsk(AgentKind.LOCAL, "Codex", emptyMap(), CtxProduct.CODEX, true).workspace)
        assertEquals("在 Hark 对话里发需求, 它在那里回复", ConnectWs.noteOf(AgentKind.CLOUD_USER, CloudProduct.HARK))
        assertEquals(ConnectWs.USER_NOTE, ConnectWs.noteOf(AgentKind.CLOUD_USER, CloudProduct.GROK))
        assertEquals(ConnectWs.USER_NOTE, ConnectWs.noteOf(AgentKind.LOCAL, CtxProduct.CODEX), "本地 Agent 也没有任务框, 写在群里 @ 它 (#779)")
        assertTrue(ConnectWs.noteIsLimit(AgentKind.CLOUD_USER, CloudProduct.HARK) && !ConnectWs.noteIsLimit(AgentKind.CLOUD_USER, CloudProduct.GROK) && !ConnectWs.noteIsLimit(AgentKind.LOCAL, CtxProduct.CODEX))
        // 离线警告与出错都用开关名称呼它 (#630)
        listOf(ConnectWs.OFFLINE, ConnectWs.issueError(502)!!, ConnectWs.issueError(409)!!).forEach { assertTrue("「${ConnectWs.TITLE}」" in it && "这一行" !in it, it) }
        assertTrue(ConnectWs.issueError(502)!!.contains("hxoad") && ConnectWs.issueError(409)!!.contains("映射") && ConnectWs.issueError(500) == null)
        // #649: 网关没送到等别的 502 照原话, hxoa 的带原因
        assertTrue(ConnectWs.canRotate("网关没送到: Hark 拒绝了请求 (403)", CtxGrantTarget("g", "a", "acc")) && !ConnectWs.canRotate("别的错", CtxGrantTarget("g", "a", "acc")))
        assertEquals(null, ConnectWs.issueError(502, "gateway", "网关没送到: x"))
        // #654 盲审: 失败后只有一个重试入口, 同 Web connect.check.ts
        val acc = CtxGrantTarget("g", "a", "acc")
        assertEquals(listOf("rotate", "retry", null, null), listOf(ConnectWs.retryOf("网关没送到: x", acc), ConnectWs.retryOf("工作区服务没连上", acc), ConnectWs.retryOf(null, acc), ConnectWs.retryOf("别的错", null)))
        assertTrue(protocol("agent-connect.ts").contains("export const CONNECT_RETRY = \"${ConnectWs.RETRY}\""))
        assertTrue(ConnectWs.issueError(502, "hxoa", "隧道连不上")!!.endsWith("原因: 隧道连不上"))
    }

    @Test
    fun 接哪个账号_候选与默认选中与Hark只读() {
        val gws = listOf(
            ConnectGateway("gw1", "家里", listOf(ConnectAgent("a1", "Hark", "c1", "working", "额度剩 80%"), ConnectAgent("a2", "Grok", null, "unread"))),
            ConnectGateway("gw2", "公司", emptyList()),
        )
        val all = ConnectWs.targetsOf(gws)
        assertEquals(listOf("gw1/a1", "gw1/a2"), all.map { it.value })
        assertEquals("working", all[0].status)
        assertEquals("gw1/a1", ConnectWs.targetDefault(all, "hark"))
        assertEquals("", ConnectWs.targetDefault(all, "没有这个"))
        assertEquals("Hark · 工作中 · 额度剩 80%", ConnectWs.targetLabel(all[0]))
        assertEquals("工作中", ConnectWs.targetStatusLabel("busy"))
        assertEquals("接入说明发到这个账号的新对话, 群里交给它的事也发到那里", ConnectWs.noteOf(AgentKind.CLOUD_USER, CloudProduct.HARK, true))
        assertEquals(listOf("read"), AgentConnect.tokenAsk(AgentKind.CLOUD_USER, "Hark", emptyMap(), CloudProduct.HARK, false, all[0].target).perms)
        assertEquals(null, AgentConnect.tokenAsk(AgentKind.LOCAL, "Codex", emptyMap(), CtxProduct.CODEX, false, all[0].target).target)
    }

    @Test
    fun 接入工作区逐项结果_有跳过才提示_文案与协议同词() {
        val items = listOf(CtxWsItem("主仓", true), CtxWsItem("HX-Home", false, "建不了连接令牌: 工作区不在了"))
        assertEquals("工作区没全接上, Agent 已照常接入: 主仓 已接入; HX-Home 已跳过 (建不了连接令牌: 工作区不在了)", ConnectWsReport.noticeOf(items))
        assertNull(ConnectWsReport.noticeOf(listOf(items[0])))
        assertNull(ConnectWsReport.noticeOf(emptyList()))
        assertEquals("工作区没全接上, Agent 已照常接入: 工作区 已跳过 (原因不明)", ConnectWsReport.text(listOf(CtxWsItem("工作区", false))))
        val ts = protocol("agent-connect.ts")
        assertTrue("\"${ConnectWsReport.HEAD}\"" in ts && "\"${ConnectWsReport.UNKNOWN}\"" in ts && " 已接入` : `" in ts && " 已跳过 (" in ts)
    }

    @Test
    fun 同时接入工作区_文案与协议同词() {
        val ts = protocol("agent-connect.ts")
        assertTrue("CONNECT_WORKSPACE = \"${ConnectWs.TITLE}\"" in ts)
        assertTrue("CONNECT_WORKSPACE_NOTE = \"${ConnectWs.NOTE}\"" in ts)
        assertTrue("CONNECT_WORKSPACE_OFFLINE = \"${ConnectWs.OFFLINE}\"" in ts)
        assertTrue("CONNECT_WORKSPACE_DEFAULT = ${ConnectWs.DEFAULT};" in ts)
        assertTrue("CONNECT_USER_NOTE = \"${ConnectWs.USER_NOTE}\"" in ts)
        assertTrue("502: \"${ConnectWs.issueError(502)}\"" in ts && "409: \"${ConnectWs.issueError(409)}\"" in ts)
        val map = protocol("mapping.ts")
        // 只在自己对话里派活的产品 (#1167): 协议里由产品适配器声明 (agent-adapter-hark.ts), 不再是 MANUAL_PRODUCTS 常量
        val hark = protocol("agent-adapter-hark.ts")
        AgentAdapters.manualProducts.forEach { p -> assertTrue("override readonly product: AgentProduct = \"$p\"" in hark && "override readonly manual = true" in hark, "只在自己对话里派活的产品 $p 同协议适配器") }
        // 安卓的 Hark 适配器 (#1144 第 3 轮) 与协议同词: 进度卡一行, 出口 IP 被拦的说法, messageId 前缀
        assertTrue("PROGRESS_HARK_LABEL = \"${HarkAgentAdapter.LABEL}\"" in hark && "PROGRESS_HARK_ONLY = \"${HarkAgentAdapter.ONLY}\"" in hark)
        assertTrue("IP_REFUSED = /hark_forbidden|Hark API error 403|Hark 拒绝了请求/i" in hark && "ID_PREFIX = /^hark_/" in hark && "DROP: readonly ConnectOptionId[] = [\"perms\", \"mention\"]" in hark)
        val h = AgentAdapters.of(CloudProduct.HARK)
        assertEquals(listOf("hark"), AgentAdapters.manualProducts)
        assertEquals("x1", AgentAdapters.bareMessageId("hark_x1"))
        assertTrue(AgentAdapters.ipRefusedText("Hark API error 403") && AgentAdapters.ipRefusedText("hark_forbidden") && !AgentAdapters.ipRefusedText("timeout"))
        assertEquals(AdapterScope(listOf("read", "send"), "self"), h.grantScope(listOf("read", "listen", "send"), "all", false))
        assertEquals(AdapterScope(listOf("read", "provision"), "all"), h.grantScope(listOf("read", "listen", "send", "provision"), "self", true))
        assertEquals(AgentAdapters.BASE, AgentAdapters.of(CloudProduct.GROK))
        assertEquals(AgentAdapters.BASE, ConnectWs.adapterOf(AgentKind.LOCAL, CloudProduct.HARK))
        assertTrue("MANUAL_PERMS: readonly CtxPerm[] = [${ConnectWs.MANUAL_PERMS.joinToString(", ") { "\"$it\"" }}]" in map)
        assertTrue("manualDispatchLine = (productName: string): string => `在 \${productName} 对话里发需求, 它在那里回复`" in map && ConnectWs.manualLine("Hark") == "在 Hark 对话里发需求, 它在那里回复")
    }

    @Test
    fun 表与协议同词() {
        val ts = protocol("agent-connect.ts")
        assertTrue("AGENT_NAME_MAX = ${AgentConnect.NAME_MAX};" in ts)
        assertTrue("AGENT_NAME_EMPTY = \"${AgentConnect.NAME_EMPTY}\"" in ts)
        assertTrue("AGENT_NAME_TAKEN = \"${AgentConnect.NAME_TAKEN}\"" in ts)
        assertTrue("agentNameKey = (name: string): string => name.trim().toLowerCase()" in ts, "重名规则与协议不一致")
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

    @Test
    fun 单独展示的产品照服务端下发_协议默认都认得_其余归其他_分类不变() {
        // 服务端没设 connectFeatured 时下发协议 FEATURED_PRODUCTS (#589), 回应缺字段时 App 用同一份 DEFAULT (#603); 这里核对默认里的每个 id App 都认得
        val def = protocolFeatured()
        assertEquals(def.cloud.size, def.of(AgentFamily.CLOUD).size, "协议默认的云产品 App 有不认得的")
        assertEquals(def.local.size, def.of(AgentFamily.LOCAL).size, "协议默认的本地产品 App 有不认得的")
        assertEquals(listOf("Hark", "Grok Bot", "Meta Muse", "其他云 Agent"), AgentFamily.CLOUD.picks(def).map { it.title })
        assertEquals(CtxProduct.OTHER, AgentFamily.LOCAL.picks(def).last())
        assertEquals(CloudProduct.OTHER, AgentFamily.CLOUD.shown("manus", def))
        assertEquals(CloudProduct.HARK, AgentFamily.CLOUD.shown("hark", def))
        assertEquals(CtxProduct.OTHER, AgentFamily.LOCAL.shown(null, def))
        // 实例换了清单: tag 与头像照它, 认不得的 id 与 other 跳过
        val mine = AgentFeatured(listOf("gemini", "nope", "other"), listOf("manus", "hark", "manus"))
        assertEquals(listOf(CloudProduct.MANUS, CloudProduct.HARK, CloudProduct.OTHER), AgentFamily.CLOUD.picks(mine))
        assertEquals(listOf(CtxProduct.GEMINI, CtxProduct.OTHER), AgentFamily.LOCAL.picks(mine))
        assertEquals(CloudProduct.MANUS, AgentFamily.CLOUD.shown("manus", mine))
        assertEquals(CloudProduct.OTHER, AgentFamily.CLOUD.shown("grok", mine))
        assertEquals(AgentKind.CLOUD_USER, AgentKinds.tokenKindOf(null, "manus"), "没单独展示的产品仍按清单分云与本地")
        assertEquals(AgentKind.LOCAL, AgentKinds.tokenKindOf(null, "kiro"))
    }

    @Test
    fun 其他按wire认_不靠枚举顺序() {
        // #603: 以后在 OTHER 后面加产品, 弹窗仍以 其他 结尾, 认不出的仍显示为 其他
        val all = Shuffled.entries
        assertEquals(listOf(Shuffled.CLAUDE, Shuffled.LATE, Shuffled.OTHER), all.picks(listOf("claude", "late", "other")))
        assertEquals(Shuffled.OTHER, all.shown("nope", listOf("claude")))
        assertEquals(Shuffled.OTHER, all.shown("late", listOf("claude")))
        assertEquals(Shuffled.LATE, all.shown("late", listOf("late")))
    }

    @Test
    fun 选了账号_名称跟账号走_按钮直接接入() {
        // 同 Web connect.check 与协议 CONNECT_JOIN / connectTargetName (#645)
        val t = ConnectTarget("g1/a1", "g1", "家里", "Hark 工作号", CtxGrantTarget("g1", "a1", "c1"))
        assertEquals("Hark 工作号", ConnectWs.targetName(t, emptyList()))
        assertTrue(ConnectWs.targetName(t.copy(label = "Hark"), listOf("Hark")) != "Hark")
        val ts = protocol("agent-connect.ts")
        assertTrue(ts.contains("export const connectSendLabel = (product: string): string => `发送到 \${product}`;"))
        assertEquals("发送到 Hark", ConnectWs.sendLabel("Hark"))
    }

    @Test
    fun 候选按插件分组_管理跳到账号() {
        // 同 Web connect.check 与协议 connectTargetSections / connectTargetPath (#647)
        fun mk(v: String, g: String? = null) = ConnectTarget(v, "g", "家", v, CtxGrantTarget("g", v, "a$v"), groupName = g)
        val secs = ConnectWs.sections(listOf(mk("1"), mk("2", "工作"), mk("3", "备用"), mk("4", "工作")), listOf("备用", "工作"))
        assertEquals(listOf("备用" to 1, "工作" to 2, "未分组" to 1), secs.map { it.first to it.second.size })
        assertEquals(listOf("" to 2), ConnectWs.sections(listOf(mk("1"), mk("2"))).map { it.first to it.second.size })
        assertEquals(listOf("g", "a", "p"), ConnectWs.path(CtxGrantTarget("g", "b", "a", "p")))
        assertEquals(listOf("g"), ConnectWs.path(CtxGrantTarget("g", "b")))
        assertTrue(protocol("agent-connect.ts").contains("export const CONNECT_TARGET_UNGROUPED = \"${ConnectWs.UNGROUPED}\""))
    }

    @Test
    fun 缺字段时的默认清单照协议() {
        assertEquals(protocolFeatured(), AgentFeatured.DEFAULT)
    }

    @Test
    fun 接入Agent的头像只画服务端face() {
        // 同 Web agentKitFace (#711): 品牌只按服务端解析的 face.product, 不再按名字猜; 产品与品牌标不同名的照 BRAND_OF
        assertEquals(com.hengxin.aioa.kit.AgentBrand.HARK, faceBrand(AgentFace(product = "hark")))
        assertEquals(com.hengxin.aioa.kit.AgentBrand.CLAUDE, faceBrand(AgentFace("a1", "claude")))
        assertEquals(com.hengxin.aioa.kit.AgentBrand.CODEX, faceBrand(AgentFace(product = "chatgpt")))
        assertNull(faceBrand(AgentFace()))
        assertNull(faceBrand(null))
    }

    @Test
    fun 选项的取值_默认与各种类可用项照协议() {
        val ts = protocol("agent-connect.ts")
        val named = mapOf("mention" to "MENTION_OPTION", "ttl" to "TTL_OPTION", "mode" to "MODE_OPTION")
        AgentKind.entries.forEach { k ->
            val key = if ('-' in k.wire) "\"${k.wire}\"" else k.wire
            val row = AgentConnect.options(k).joinToString(", ") { named[it.id] ?: "permsOption(\"${k.wire}\")" }
            assertTrue("  $key: [$row]," in ts, "CONNECT_OPTIONS.${k.wire} 与协议不一致")
            AgentConnect.options(k).firstOrNull { it.id == "perms" }?.let { p ->
                assertEquals(k.perms, p.choices.map { it.first })
                assertEquals(k.perms.filter { it !in AgentConnect.PERMS_OPT_IN }, p.initial)
            }
        }
        assertTrue("choices: all.map((p) => ({ value: p, label: CTX_PERM_LABEL[p] })), initial: all.filter((p) => !CTX_PERMS_OPT_IN.includes(p))" in ts, "权限选项与协议不一致")
        assertTrue("export const CTX_PERMS_OPT_IN: readonly CtxPerm[] = [${AgentConnect.PERMS_OPT_IN.joinToString(", ") { "\"$it\"" }}];" in protocol("ctx.ts"), "颁发时要显式勾选的权限与协议不一致")
        fun quoted(l: List<String>) = l.joinToString(", ") { "\"$it\"" }
        val opt = AgentKind.entries.flatMap { AgentConnect.options(it) }.associateBy { it.id }
        val mention = opt.getValue("mention")
        assertTrue("choices: ([${quoted(mention.choices.map { it.first })}] as const).map((m) => ({ value: m, label: CTX_MENTION_LABEL[m] })), initial: [${quoted(mention.initial)}]" in ts, "谁能 @ 与协议不一致")
        val mode = opt.getValue("mode")
        assertTrue("choices: ([${quoted(mode.choices.map { it.first })}] as const).map((m) => ({ value: m, label: CONNECT_MODE_CHOICE[m] })), initial: [${quoted(mode.initial)}]" in ts, "干活方式与协议不一致")
        assertTrue("CONNECT_MODE_CHOICE: Record<AgentMode, string> = { ${AgentConnect.MODE_CHOICE.entries.joinToString(", ") { "${it.key}: \"${it.value}\"" }} }" in ts, "干活方式的说法与协议不一致")
        assertTrue("label: \"${mode.label}\"" in ts, "干活方式的标签与协议不一致")
        val ttl = opt.getValue("ttl")
        assertTrue("choices: [{ value: TTL_FOLLOW, label: \"${ttl.choices.first().second}\" }, ...TTL_DAYS.map((d) => ({ value: String(d), label: `\${d} 天` }))], initial: [TTL_FOLLOW]" in ts, "有效期与协议不一致")
        assertEquals(listOf(AgentConnect.TTL_FOLLOW), ttl.initial)
        assertTrue(ttl.choices.drop(1).all { (v, l) -> l == "$v 天" })
    }
}

private enum class Shuffled(override val wire: String, override val title: String) : AgentProduct {
    CLAUDE("claude", "Claude Code"),
    OTHER("other", "其他"),
    LATE("late", "排在其他后面的产品"),
}

/** 协议的默认单独展示清单 (FEATURED_PRODUCTS), 服务端没设 connectFeatured 时下发它; 截图与单测拿它当服务端回的数据。 */
fun protocolFeatured(): AgentFeatured {
    val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
    val ts = File(root, "protocol/src/v1/agent-kinds.ts").readText()
    val block = ts.substringAfter("FEATURED_PRODUCTS: AgentFeatured = {").substringBefore("};")
    fun side(k: String) = Regex("$k: \\[([^\\]]*)\\]").find(block)!!.groupValues[1].split(",").map { it.trim().trim('"') }.filter { it.isNotEmpty() }
    return AgentFeatured(side("local"), side("cloud"))
}

/** 额度徽标与接入进度 (#653), 与 Web connect.check.ts 同输入同结果; 字与协议逐字核对。 */
class ConnectProgressTest {
    private fun protocol(file: String): String {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
        return File(root, "protocol/src/v1/$file").readText()
    }

    @Test
    fun 额度徽标同协议() {
        assertEquals("读额度", ConnectQuota.LOADING.text)
        assertEquals("额度取不到", ConnectQuota.MISSING.text)
        assertEquals("danger", ConnectQuota.of("403", emptyList()).tone)
        assertEquals(ConnectQuota.State.EMPTY, ConnectQuota.of(null, emptyList()).state)
        assertEquals("剩 72%", ConnectQuota.of(null, listOf(28.0)).text)
        assertEquals(30, ConnectQuota.of(null, listOf(20.0, 70.0)).left, "最紧的那项")
        assertEquals(listOf("success", "warning", "danger"), listOf(28.0, 70.0, 90.0).map { ConnectQuota.of(null, listOf(it)).tone }, "30 以下黄, 10 以下红")
        val ts = protocol("plugin-cloud-agent-account.ts")
        listOf(ConnectQuota.LOADING, ConnectQuota.MISSING, ConnectQuota.of("x", emptyList()), ConnectQuota.of(null, emptyList())).forEach { assertTrue(ts.contains("\"${it.text}\""), it.text) }
    }

    @Test
    fun 接入进度五步() {
        fun st(s: List<ConnectStep>) = s.joinToString(",") { it.state }
        assertEquals("active,pending,pending,pending,pending", st(ConnectProgress.steps(null, issuing = true)))
        val fail = ConnectProgress.steps(null, err = "网关没送到: Hark 拒绝了请求 (403)")
        assertEquals("revoked,failed,pending,pending,pending", st(fail))
        assertEquals("已收回", ConnectProgress.STATE_TEXT.getValue(fail[0].state))
        assertEquals(ConnectProgress.STATUS_FAILED, ConnectProgress.status(fail))
        assertEquals(ConnectProgress.STATUS_ACTIVE, ConnectProgress.status(ConnectProgress.steps(null, issuing = true)))
        assertEquals("经网关送达接入说明失败", ConnectProgress.line(fail, 0))
        val g = ConnectGrantState("ctx_1", 1000, CtxGrantTarget("g", "a", "acc", "p"), delivered = 2000)
        val s1 = ConnectProgress.steps(g, replies = listOf(1500))
        assertEquals("done,done,active,pending,pending", st(s1), "送达前的旧消息不算回复")
        assertEquals("授权 ctx_1", s1[0].basis)
        assertEquals("正在等: Agent 回复 / 处理 · 已等 5 秒", ConnectProgress.line(s1, 7000))
        assertEquals("done,done,done,active,pending", st(ConnectProgress.steps(g, status = "working")))
        assertEquals("done,done,done,done,active", st(ConnectProgress.steps(g.copy(opened = 4000), replies = listOf(3000))))
        assertEquals("已接入", ConnectProgress.line(ConnectProgress.steps(g.copy(opened = 4000), replies = listOf(3000), joinedAt = 5000), 9000))
        assertEquals(ConnectProgress.STATUS_DONE, ConnectProgress.status(ConnectProgress.steps(g.copy(opened = 4000), replies = listOf(3000), joinedAt = 5000)))
        assertEquals("done,done,active,done,pending", st(ConnectProgress.steps(g.copy(opened = 4000))))
        val ts = protocol("agent-connect.ts")
        ConnectProgress.STEPS.forEach { (id, title) -> assertTrue(ts.contains("$id: \"$title\""), title) }
        ConnectProgress.STATE_TEXT.forEach { (id, text) -> assertTrue(ts.contains("$id: \"$text\""), text) }
        listOf(ConnectProgress.STATUS_FAILED, ConnectProgress.STATUS_DONE, ConnectProgress.STATUS_ACTIVE).forEach { assertTrue(ts.contains("\"$it\""), it) }
    }

    @Test
    fun 接法表与任务框_与协议同词() {
        val ts = protocol("connect-prompt.ts")
        ConnectRoutes.Route.entries.forEach { r -> assertTrue("\"${r.wire}\": {" in ts || "${r.wire}: {" in ts, "接法 ${r.wire} 不在协议表里") }
        assertTrue("local: { identity: \"bot\", modes: [\"listen\"], gateway: false, taskRequired: false" in ts)
        assertTrue("\"cloud-poll\": { identity: \"group\", modes: [\"schedule\"], gateway: true, taskRequired: true" in ts)
        assertTrue("\"cloud-push\": { identity: \"group\", modes: [\"push\", \"feed\"], gateway: true, taskRequired: true" in ts)
        assertTrue("\"cloud-user\": { identity: \"bot\", modes: [\"listen\"], gateway: true, taskRequired: false" in ts)
        // 只有定时巡群有任务框 (#779, 同协议 connectTaskOf): 本地与用户触发没有, 接入窗口不画任务框与模板
        assertTrue("connectTaskOf = (r: ConnectRoute): ConnectTaskField | null => (CONNECT_SPECS[r].taskRequired ? POLL_TASK : null)" in ts)
        assertEquals(listOf(null, null, ConnectRoutes.POLL_TASK, ConnectRoutes.POLL_TASK), ConnectRoutes.Route.entries.map { ConnectRoutes.task(it) })
        // 范围选了本议题时写在议题里 @ 它 (#844)
        assertTrue("const at = topic ? CONNECT_TOPIC_NOTE : CONNECT_USER_NOTE;" in protocol("agent-connect.ts") && "return x.at;" in protocol("agent-adapter.ts") && "local: { family: \"local\", key: false, scoped: true, bridged: false" in protocol("agent-kinds.ts"), "协议 connectNoteOf 本地写在群里 @ 它")
        ConnectRoutes.POLL_TASK.let { t -> assertTrue("{ label: \"${t.label}\", hint: \"${t.hint}\", required: ${t.required} }" in ts, "任务框 ${t.label} 与协议不一致") }
        assertTrue("CONNECT_VIA_LABEL = \"${ConnectRoutes.VIA_LABEL}\"" in ts)
        assertTrue("CONNECT_VIA_TEXT: Readonly<Record<ConnectVia, string>> = { send: \"${ConnectRoutes.VIA_TEXT.getValue("send")}\", copy: \"${ConnectRoutes.VIA_TEXT.getValue("copy")}\" }" in ts)
        assertTrue("CONNECT_VIA_COPY_NOTE = \"${ConnectRoutes.VIA_COPY_NOTE}\"" in ts)
        assertTrue("CONNECT_WAIT = \"${ConnectRoutes.WAIT}\"" in ts && "CONNECT_WAIT_NOTE = \"${ConnectRoutes.WAIT_NOTE}\"" in ts)
        assertTrue("CONNECT_QUOTA_ERROR = \"${ConnectWs.QUOTA_ERROR}\"" in protocol("agent-connect.ts"))
        assertTrue("CONNECT_TARGET_POLL_NOTE = \"${ConnectRoutes.TARGET_POLL_NOTE}\"" in protocol("agent-connect.ts"))
    }

    @Test
    fun 网关直送照接法表_定时巡群与仅推送放开_本地不带账号() {
        val t = CtxGrantTarget("gw", "a1", "acc")
        assertEquals(ConnectRoutes.Route.CLOUD_PUSH, ConnectRoutes.of(AgentKind.CLOUD_POLL, "push"))
        assertEquals(null, AgentConnect.tokenAsk(AgentKind.LOCAL, "x", target = t).target)
        assertEquals(t, AgentConnect.tokenAsk(AgentKind.CLOUD_USER, "x", target = t).target)
        assertEquals(t, AgentConnect.pollAsk("早报", "看帖", target = t).target)
        assertEquals(ConnectRoutes.VIA_SEND, ConnectRoutes.viaDefault(ConnectRoutes.Route.CLOUD_POLL, 2))
        assertEquals(ConnectRoutes.VIA_COPY, ConnectRoutes.viaDefault(ConnectRoutes.Route.LOCAL, 2))
        assertEquals(ConnectRoutes.TARGET_POLL_NOTE, ConnectWs.noteOf(AgentKind.CLOUD_POLL, null, picked = true))
    }

    @Test
    fun 选中账号额度低或出错时提醒() {
        // 同 Web connect.check 与协议 connectQuotaWarn
        assertTrue("只剩 20%" in ConnectWs.quotaWarn(ConnectQuota.of(null, listOf(80.0))))
        // #1929: 已用超过 85% 与派活同一条线
        assertTrue(ConnectWs.quotaWarn(ConnectQuota.of(null, listOf(92.0))).startsWith("这个账号已用 92%, 超过 85% 不算可用, 自动派不会选它"))
        assertEquals(ConnectWs.QUOTA_ERROR, ConnectWs.quotaWarn(ConnectQuota.of("403", emptyList())))
        assertEquals("", ConnectWs.quotaWarn(ConnectQuota.of(null, listOf(28.0, 41.0))))
        assertEquals(ConnectWs.QUOTA_UNKNOWN, ConnectWs.quotaWarn(ConnectQuota.MISSING))
        assertEquals(ConnectWs.QUOTA_UNKNOWN, ConnectWs.quotaWarn(ConnectQuota.of(null, emptyList())))
        assertEquals("", ConnectWs.quotaWarn(ConnectQuota.LOADING))
        assertEquals("", ConnectWs.quotaWarn(null))
    }

    @Test
    fun scopeOption() {
        // 范围 (#723, 同 Web connect.check): 只列群所在的层级, 只有本群或定时巡群不出; 选了按它颁发, 层级没有退回本群
        val place = AgentConnect.Place(project = "j:dev", workspace = "w:team")
        val opt = AgentConnect.options(AgentKind.CLOUD_USER, CloudProduct.HARK, false, place)
        assertEquals("scope", opt.first().id)
        assertEquals(listOf("本群", "本项目", "本工作区"), opt.first().choices.map { it.second })
        assertTrue(AgentConnect.options(AgentKind.CLOUD_USER, CloudProduct.HARK, false).none { it.id == "scope" })
        assertTrue(AgentConnect.options(AgentKind.CLOUD_POLL, null, false, place).none { it.id == "scope" })
        assertEquals("project" to "j:dev", AgentConnect.scopeOf("project", "1002", place))
        assertEquals("room" to "1002", AgentConnect.scopeOf("domain", "1002", place))
        assertEquals("project", AgentConnect.tokenAsk(AgentKind.CLOUD_USER, "Hark", mapOf("scope" to listOf("project")), CloudProduct.HARK).scope)
        assertTrue(AgentConnect.summary(AgentKind.CLOUD_USER, mapOf("scope" to listOf("workspace")), CloudProduct.HARK, false, place).startsWith("范围 本工作区 · "))
        // 层级名与群数, 选了非本群的一句后果 (#723 评审, 同 Web connect.check)
        val named = AgentConnect.Place("d:fe", "j:dev", "w:team", mapOf("domain" to "前端", "project" to "开发组", "workspace" to "HX-OA"), mapOf("domain" to 1, "project" to 2, "workspace" to 3))
        val sc = AgentConnect.options(AgentKind.CLOUD_USER, CloudProduct.HARK, false, named).first()
        assertTrue(sc.wrap)
        assertEquals(listOf("本群", "本域 · 前端 · 1 个群", "本项目 · 开发组 · 2 个群", "本工作区 · HX-OA · 3 个群"), sc.choices.map { sc.text(it) })
        assertTrue(AgentConnect.summary(AgentKind.CLOUD_USER, emptyMap(), CloudProduct.HARK, false, named).startsWith("范围 本群 · "))
        assertEquals(null, AgentConnect.scopeHint("room", named))
        val ph = AgentConnect.scopeHint("project", named)!!
        assertTrue(!ph.warn && ph.text.startsWith("本项目「开发组」的 2 个群都能 @ 它; 它会按需读范围内别的群") && "最多 3 个群同时干活, 其余排队" in ph.text)
        val wh = AgentConnect.scopeHint("workspace", named)!!
        assertTrue(wh.warn && wh.text.startsWith("影响 3 个群: 本工作区「HX-OA」的 3 个群都能 @ 它"))
        assertEquals(null, AgentConnect.scopeHint("domain", place))
        assertTrue("CTX_BRIDGE_SLOTS = ${AgentConnect.BRIDGE_SLOTS};" in protocol("ctx.ts"))
        val ts = protocol("agent-connect.ts")
        assertTrue("id: \"scope\", label: \"范围\", multi: false" in ts, "范围选项与协议不一致")
        AgentConnect.SCOPE_CHOICE.forEach { (k, v) -> assertTrue("$k: \"$v\"" in ts, "范围 $k 的名字与协议不一致") }
        assertTrue("SCOPE_READ_TOGGLE = \"${AgentKinds.SCOPE_READ_TOGGLE}\";" in protocol("agent-kinds.ts") && "SCOPE_READ_TOGGLE_SUB = \"${AgentKinds.SCOPE_READ_TOGGLE_SUB}\";" in protocol("agent-kinds.ts"))
    }

    // 从议题里打开 (#844, 同协议 connect.check): 范围多 本议题 并默认选它, 按群加议题颁发; 议题 Agent 只进它的议题的 @ 候选
    @Test
    fun 本议题范围() {
        val place = AgentConnect.Place(topic = AgentConnect.Topic(42, "登录页白屏"))
        val scope = AgentConnect.options(AgentKind.CLOUD_USER, CloudProduct.GROK, false, place).first { it.id == "scope" }
        assertEquals(listOf("topic", "room"), scope.choices.map { it.first })
        assertEquals(listOf("topic"), scope.initial)
        assertEquals("本议题 · 登录页白屏", scope.text(scope.choices[0]))
        assertEquals("topic" to "42", AgentConnect.scopeOf("topic", "1003", place))
        assertEquals("room" to "1003", AgentConnect.scopeOf("topic", "1003"))
        assertEquals(mapOf("scope" to listOf("topic")), AgentConnect.topicValues(place))
        assertTrue(AgentConnect.scopeHint("topic", place)!!.text.contains("登录页白屏"))
        assertEquals("接入后在议题里 @ 它下指令", ConnectWs.noteOf(AgentKind.CLOUD_USER, CloudProduct.GROK, topic = true))
        assertTrue(AgentConnect.options(AgentKind.CLOUD_USER, CloudProduct.GROK, false).none { it.id == "scope" })
        assertTrue(AgentKinds.mentionable(true, true, 7, 7) && !AgentKinds.mentionable(true, true, 7, null) && !AgentKinds.mentionable(true, true, 7, 8))
        assertTrue(AgentKinds.mentionable(true, true, null, 7))
    }
}
