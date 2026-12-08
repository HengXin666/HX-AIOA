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
    CLOUD_USER("cloud-user", AgentFamily.CLOUD, CloudMode.USER, "你发话它才动, 只用我们给的工具", true, listOf("read", "send")),
    CLOUD_POLL("cloud-poll", AgentFamily.CLOUD, CloudMode.POLL, "它定时看群消息, 自己接活处理", false, listOf("read", "send"));

    /** "本地 Agent" / "云 Agent · 用户触发" (同协议 kindTitle)。 */
    val title: String get() = mode?.let { "${family.label} · ${it.tab}" } ?: family.label

    companion object {
        fun of(wire: String?): AgentKind? = entries.firstOrNull { it.wire == wire }
        fun cloud(m: CloudMode): AgentKind = if (m == CloudMode.USER) CLOUD_USER else CLOUD_POLL
    }
}

/** 本地 Agent 接的哪个产品 (协议 CtxProduct): 决定网页指引的写法; 名字同 Web PRODUCT_INFO。 */
enum class CtxProduct(val wire: String, val title: String, val hint: String) {
    CLAUDE("claude", "Claude Code", "Anthropic 的命令行编程 Agent"),
    CODEX("codex", "Codex", "OpenAI 的命令行编程 Agent"),
    DSH("dsh", "DSH", "DeepSeek Harness"),
    OMP("omp", "OMP", "oh-my-pi, pi 的分支"),
    OTHER("other", "其他 Agent", "能跑命令行的任意 Agent");

    companion object {
        val DEFAULT = OTHER
    }
}

/**
 * 两种叫法 (#399 #534, 与 Web ui/chat/agent-kinds.ts 同词): 本地 Agent 是成员电脑上的 Codex, Claude Code 等; 云 Agent 是云端的个人助理,
 * 用户触发的拿外接令牌, 定时巡群的拿群密钥。令牌页仍叫 "外接令牌"。
 */
object AgentKinds {
    const val CLOUD = "云 Agent"
    const val LOCAL = "本地 Agent"
    const val MEMBERS = "成员"
    const val CLOUD_NOTE = "群主接入"
    const val MY_LOCAL = "我的$LOCAL"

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

    /** 群顶的一行: "小明的助手 (本地 Agent, 小明 颁发), 小红的 Codex (本地 Agent, 小红 颁发) 在读"; 没有就是 null。 */
    fun readersLine(bots: List<Pair<String, String>>): String? =
        bots.takeIf { it.isNotEmpty() }?.joinToString(", ") { (name, issuer) -> "$name ($LOCAL, ${issuedBy(issuer)})" }?.let { "$it 在读" }

    /** 群资料 "我的本地 Agent" 一行的说明 (同 Web myExtLine): 我颁发的在读这个群就列名字; bots 是 (显示名, 颁发者 uid)。 */
    fun myLine(bots: List<Pair<String, String>>, me: String?): String {
        val mine = bots.filter { me != null && it.second == me }.map { it.first }
        return if (mine.isNotEmpty()) "${mine.joinToString(", ")} 在读这个群" else "在群成员的 + 里接入 Agent, 让 Codex, Claude Code 读这个群"
    }
}
