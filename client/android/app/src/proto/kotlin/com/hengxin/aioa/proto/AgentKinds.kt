package com.hengxin.aioa.proto

/** 群里 @ 候选的种类; 分组顺序即声明顺序。 */
enum class MentionKind { All, Cloud, Local, Member }

// 三种 Agent (#534), 照 protocol/src/v1/agent-kinds.ts 的 AGENT_KINDS 一张表移植; 改说法或加种类只动这里, 单测逐字核对协议
enum class AgentFamily(val wire: String, val label: String, val line: String) {
    LOCAL("local", AgentKinds.LOCAL, "你电脑上的 Claude Code, Codex 等"),
    CLOUD("cloud", AgentKinds.CLOUD, "云端容器里的个人助理, 发消息指挥它"),
}

enum class CloudMode(val wire: String, val tab: String) {
    USER("user", "用户触发"),
    POLL("poll", "定时巡群"),
}

/** token: 拿外接令牌 (hxc_), 否则拿群密钥 (hxk_); perms 是这种 Agent 的权限上限 (CtxPerm 的 wire)。 */
enum class AgentKind(val wire: String, val family: AgentFamily, val mode: CloudMode?, val line: String, val token: Boolean, val perms: List<String>) {
    LOCAL("local", AgentFamily.LOCAL, null, "被 @ 时干活, 用你电脑上的命令行", true, listOf("read", "listen", "send")),
    CLOUD_USER("cloud-user", AgentFamily.CLOUD, CloudMode.USER, "临时帮你干一件事, 用完就失效", true, listOf("read", "listen", "send")),
    CLOUD_POLL("cloud-poll", AgentFamily.CLOUD, CloudMode.POLL, "长期定时看群, 自己接活处理", false, listOf("read", "send"));

    /** "本地 Agent" / "云 Agent · 用户触发" (同协议 kindTitle)。 */
    val title: String get() = mode?.let { "${family.label} · ${it.tab}" } ?: family.label

    companion object {
        fun of(wire: String?): AgentKind? = entries.firstOrNull { it.wire == wire }
        fun cloud(m: CloudMode): AgentKind = if (m == CloudMode.USER) CLOUD_USER else CLOUD_POLL
    }
}

/** 接入窗口里 "你用的是哪个" 的一项 (协议 AgentProduct): 本地 Agent 是 CtxProduct, 云 Agent 是 CloudProduct (#571)。 */
interface AgentProduct {
    val wire: String
    val title: String
}

/** 本地 Agent 接的哪个产品 (协议 CtxProduct): 接入窗口里主人点选 (#571), 网页指引按它出写法; 顺序与名字照协议 CTX_PRODUCT_TITLE。 */
enum class CtxProduct(override val wire: String, override val title: String) : AgentProduct {
    CLAUDE("claude", "Claude Code"),
    CODEX("codex", "Codex"),
    GEMINI("gemini", "Gemini CLI"),
    ANTIGRAVITY("antigravity", "Antigravity CLI"),
    COPILOT("copilot", "Copilot CLI"),
    CURSOR("cursor", "Cursor CLI"),
    OPENCODE("opencode", "OpenCode"),
    PI("pi", "Pi"),
    OPENCLAW("openclaw", "OpenClaw"),
    QWEN("qwen", "Qwen Code"),
    KIMI("kimi", "Kimi Code"),
    DSH("dsh", "DSH"),
    MISTRAL("mistral", "Mistral Vibe"),
    OMP("omp", "OMP"),
    KIRO("kiro", "Kiro CLI"),
    AMP("amp", "Amp"),
    DROID("droid", "Factory Droid"),
    WARP("warp", "Warp"),
    JUNIE("junie", "Junie CLI"),
    GROK("grok", "Grok Build"),
    MUSE("muse", "Muse Code"),
    DEVIN("devin", "Devin CLI"),
    GOOSE("goose", "Goose"),
    CRUSH("crush", "Crush"),
    AIDER("aider", "Aider"),
    CLINE("cline", "Cline CLI"),
    KILO("kilo", "Kilo CLI"),
    HERMES("hermes", "Hermes Agent"),
    AUGGIE("auggie", "Auggie"),
    OPENHANDS("openhands", "OpenHands"),
    IFLOW("iflow", "iFlow CLI"),
    CODEBUDDY("codebuddy", "CodeBuddy Code"),
    QODER("qoder", "Qoder CLI"),
    TRAE("trae", "TRAE Agent"),
    OTHER("other", "其他 Agent");

    companion object {
        val DEFAULT = OTHER
    }
}

/** 云 Agent 是哪个产品 (协议 CloudProduct): 接入窗口里主人点选 (#571), 网页指引写上产品名; 顺序与名字照协议 CLOUD_PRODUCT_TITLE。 */
enum class CloudProduct(override val wire: String, override val title: String) : AgentProduct {
    HARK("hark", "Hark"),
    MANUS("manus", "Manus"),
    CHATGPT("chatgpt", "ChatGPT"),
    CLAUDE("claude", "Claude"),
    GEMINI("gemini", "Gemini"),
    DEVIN("devin", "Devin"),
    GENSPARK("genspark", "Genspark"),
    COZE("coze", "扣子"),
    OPENCLAW("openclaw", "OpenClaw"),
    KIMI("kimi", "Kimi"),
    MINIMAX("minimax", "MiniMax Agent"),
    GROK("grok", "Grok Bot"),
    MUSE("muse", "Meta Muse"),
    PERPLEXITY("perplexity", "Perplexity Computer"),
    HERMES("hermes", "Hermes Agent"),
    OTHER("other", "其他云 Agent"),
}

/** 这一类 Agent 可点的产品 (协议 FAMILY_PRODUCTS)。 */
val AgentFamily.products: List<AgentProduct> get() = if (this == AgentFamily.LOCAL) CtxProduct.entries else CloudProduct.entries

/**
 * 两种叫法 (#399 #534, 与 Web ui/chat/agent-kinds.ts 同词): 本地 Agent 是成员电脑上的 Codex, Claude Code 等; 云 Agent 是云端的个人助理,
 * 用户触发的拿外接令牌, 定时巡群的拿群密钥。令牌页仍叫 "外接令牌"。
 */
object AgentKinds {
    const val CLOUD = "云 Agent"
    const val LOCAL = "本地 Agent"
    const val MEMBERS = "成员"
    const val CLOUD_NOTE = "群主接入"
    // 群成员 + 菜单与接入页的标题
    const val CONNECT = "接入 Agent"
    // 群资料里读这个群的外接 Agent (本地 Agent 与用户触发的云 Agent) 一段, 同 Web BOTS_TITLE / BOTS_EMPTY
    const val BOTS_TITLE = "读这个群的 Agent"
    const val BOTS_EMPTY = "还没有, 在群成员的 + 里接入"

    /** @ 选择的组头: 全体不画组头 (空串)。 */
    fun label(kind: MentionKind): String = when (kind) {
        MentionKind.All -> ""
        MentionKind.Cloud -> CLOUD
        MentionKind.Local -> LOCAL
        MentionKind.Member -> MEMBERS
    }

    /** 本地 Agent 那一行的备注: 组头已写种类, 只写谁颁发。 */
    fun issuedBy(issuer: String): String = "$issuer 颁发"

    /** 外接令牌发的消息上的身份标: "本地 Agent · 小明的" / "云 Agent · 小明的" (用户触发); 认不出颁发人时只写种类。 */
    fun botTag(kind: AgentKind?, owner: String?): String {
        val label = (kind ?: AgentKind.LOCAL).family.label
        return owner?.let { "$label · ${it}的" } ?: label
    }

    /** 群顶的一行: "小明的助手 (本地 Agent, 小明 颁发), 小红的 Hark (云 Agent, 小红 颁发) 在读"; 没有就是 null。bots 是 (显示名, 种类, 颁发人)。 */
    fun readersLine(bots: List<Triple<String, AgentKind, String>>): String? =
        bots.takeIf { it.isNotEmpty() }?.joinToString(", ") { (name, kind, issuer) -> "$name (${kind.family.label}, ${issuedBy(issuer)})" }?.let { "$it 在读" }
}
