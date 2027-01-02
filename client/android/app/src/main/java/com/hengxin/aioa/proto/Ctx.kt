package com.hengxin.aioa.proto

// 外接令牌 (#266): 照 protocol/src/v1/ctx.ts 移植, 只放客户端用到的类型与常量
object Ctx {
    const val TOKEN_PREFIX = "hxc_"
    const val ID_PREFIX = "ctx_"
    const val MENTION_PREFIX = CtxKeys.MENTION_PREFIX
    const val SOURCE_TYPE = "ctx"
    const val MASK_TEXT = "[已屏蔽]"
    const val REDACT_TEXT = "***"
    const val ALIAS_PREFIX = "alias:"
    const val TTL_DEFAULT_DAYS = CtxKeys.TTL_DEFAULT_DAYS
    const val TTL_MAX_DAYS = CtxKeys.TTL_MAX_DAYS
    const val SETTING_TTL = CtxKeys.SETTING_TTL
    const val NAME_MAX = 32
    const val MENTION_USERS_MAX = 100
    // 机器人显示名 "{颁发者}的{令牌名}" 由服务端给出, 两端直接展示
    const val NAME_JOIN = "的"
    const val SETTING_ISSUER_PREFIX = CtxKeys.SETTING_ISSUER_PREFIX
    const val QUOTE_CHARS = 20

    const val PATH_GRANTS = ApiPaths.PATH_CTX_GRANTS
    const val PATH_FILTERS = ApiPaths.PATH_CTX_FILTERS
    const val SEG_GRANTS = "ctx-grants"
    const val SEG_FILTERS = "ctx-filters"
    // 群成员看本群在读的外接机器人: api/v1/chats/{channel}/ctx
    const val SEG_CHATS = "chats"
    const val SEG_CHAT_CTX = "ctx"

    fun mention(id: String) = MENTION_PREFIX + id

    /** 机器人回帖的来源 id 与 @ 目标同形。 */
    fun sourceId(id: String) = mention(id)

    fun isCtxSource(sid: String?) = sid?.startsWith(MENTION_PREFIX) == true
}

/** 范围跟 #259 的层级走: 工作区 w:, 项目 j:, 域 d:, 单群 channel。 */
sealed class CtxScope(val kind: CtxScopeKind) {
    data class Workspace(val id: String) : CtxScope(CtxScopeKind.WORKSPACE)
    data class Project(val id: String) : CtxScope(CtxScopeKind.PROJECT)
    data class Domain(val id: String) : CtxScope(CtxScopeKind.DOMAIN)
    // topic: 议题范围 (#844), 只是这个议题的成员
    data class Room(val channel: String, val topic: Long? = null) : CtxScope(CtxScopeKind.ROOM)

    /** 工作区 / 项目 / 域给 id, 单群给 channel。 */
    val target: String get() = when (this) {
        is Workspace -> id
        is Project -> id
        is Domain -> id
        is Room -> channel
    }

    companion object {
        fun of(kind: CtxScopeKind, target: String): CtxScope = when (kind) {
            CtxScopeKind.WORKSPACE -> Workspace(target)
            CtxScopeKind.PROJECT -> Project(target)
            CtxScopeKind.DOMAIN -> Domain(target)
            CtxScopeKind.ROOM -> Room(target)
        }
    }
}

enum class CtxScopeKind(val wire: String, val prefix: String) {
    WORKSPACE("workspace", "w:"),
    PROJECT("project", "j:"),
    DOMAIN("domain", "d:"),
    ROOM("room", "");

    companion object {
        fun of(wire: String?): CtxScopeKind? = entries.firstOrNull { it.wire == wire }
    }
}

enum class CtxPerm(val wire: String) {
    READ("read"), LISTEN("listen"), SEND("send"), DISPATCH("dispatch"), REGISTER("register"), PROVISION("provision"), SKILLS("skills");

    companion object {
        fun of(wire: String?): CtxPerm? = entries.firstOrNull { it.wire == wire }
    }
}

const val CTX_TRIGGER_MENTION = "mention"

/** 谁能 @ 这个机器人: 仅颁发者 (默认), 看得到本群的所有人, 或指定账号 (颁发者总在内)。 */
enum class CtxMentionMode(val wire: String) {
    SELF("self"), ALL("all"), LIST("list");

    companion object {
        fun of(wire: String?): CtxMentionMode? = entries.firstOrNull { it.wire == wire }
    }
}

data class CtxMention(val mode: CtxMentionMode, val users: List<String>? = null) {
    companion object {
        val DEFAULT = CtxMention(CtxMentionMode.SELF)
    }
}

/** 账号 uid 能不能 @ 触发这把令牌; uid 为空表示发送者不是账号, 只有 all 放行。 */
fun ctxMentionAllows(g: CtxGrant, uid: String?): Boolean {
    val m = g.mention ?: CtxMention.DEFAULT
    if (m.mode == CtxMentionMode.ALL) return true
    if (uid == null) return false
    return uid == g.uid || (m.mode == CtxMentionMode.LIST && m.users?.contains(uid) == true)
}

data class CtxGrant(
    val id: String,
    val name: String,
    val uid: String,
    val scope: CtxScope,
    val perms: List<CtxPerm>,
    val triggers: List<String>,
    val filter: String? = null,
    /** 没有时按 CtxMention.DEFAULT。 */
    val mention: CtxMention? = null,
    val prefix: String,
    val created: Long,
    val expires: Long,
    val used: Long? = null,
    val client: String? = null,
    /** 第一次用令牌调 /ctx 的时间 (agent_joined), 接入链接第一次被读取与接入说明送达的时间 (#653, 接入进度的依据)。 */
    val joined: Long? = null,
    val opened: Long? = null,
    val delivered: Long? = null,
    /** 本地 Agent 或用户触发的云 Agent (#534), 按协议 tokenKindOf 从数据推导; 认不出是 null, 显示 Agent (#586)。 */
    val kind: AgentKind? = null,
    /** 网关账号 (#640): 有值时派活发到这个账号的新对话。 */
    val target: CtxGrantTarget? = null,
    /** 网关回复归档到群 (#641): 只有显式 false 是关。 */
    val archive: Boolean? = null,
    /** 回复按信息流展示 (#710): 桥接回复里的信息流显示成卡片; 只有显式 false 是关。 */
    val feed: Boolean? = null,
    /** 颁发人在线改权限的审计 (#882): 新的在后, 服务端只留最近 20 条。 */
    val permsLog: List<CtxPermsChange> = emptyList(),
) {
    fun expired(now: Long) = expires <= now
}

/** 一次权限变更 (协议 CtxPermsChange): by 是改的人 uid, from / to 是改前改后。 */
data class CtxPermsChange(val by: String, val at: Long, val from: List<CtxPerm>, val to: List<CtxPerm>)

// 过滤器: 账号在设置里声明, 令牌引用, Agent 看不到; drop / mask 命中即停, redact / alias 可叠加
enum class CtxMatchKind(val wire: String) {
    TEXT("text"), FILE("file"), CARD("card"), BUNDLE("bundle");

    companion object {
        fun of(wire: String?): CtxMatchKind? = entries.firstOrNull { it.wire == wire }
    }
}

data class CtxMatch(
    val from: List<String>? = null,
    val rooms: List<String>? = null,
    val kinds: List<CtxMatchKind>? = null,
    val text: String? = null,
)

sealed class CtxRule(val action: CtxRuleAction) {
    abstract val `when`: CtxMatch

    data class Drop(override val `when`: CtxMatch) : CtxRule(CtxRuleAction.DROP)
    data class Mask(override val `when`: CtxMatch, val with: String? = null) : CtxRule(CtxRuleAction.MASK)
    data class Redact(override val `when`: CtxMatch, val pattern: String, val with: String? = null) : CtxRule(CtxRuleAction.REDACT)
    data class Alias(override val `when`: CtxMatch, val `as`: String) : CtxRule(CtxRuleAction.ALIAS)
}

enum class CtxRuleAction(val wire: String) {
    DROP("drop"), MASK("mask"), REDACT("redact"), ALIAS("alias");

    companion object {
        fun of(wire: String?): CtxRuleAction? = entries.firstOrNull { it.wire == wire }
    }
}

data class CtxFilter(val id: String, val name: String, val rules: List<CtxRule>, val v: Int = 1)

// 对外的消息形状: 过滤与预览都只看它
enum class CtxMsgKind(val wire: String, val match: CtxMatchKind) {
    TEXT("text", CtxMatchKind.TEXT),
    IMAGE("image", CtxMatchKind.FILE),
    FILE("file", CtxMatchKind.FILE),
    CARD("card", CtxMatchKind.CARD),
    FEED("feed", CtxMatchKind.CARD),
    MAIL("mail", CtxMatchKind.CARD),
    BUNDLE("bundle", CtxMatchKind.BUNDLE),
}

data class CtxQuote(val seq: Long, val from: String, val name: String, val text: String)
data class CtxAttach(val type: String, val summary: String, val handle: String)
data class CtxBundleItem(val from: String, val name: String, val text: String)
data class CtxBundleCard(val count: Int, val head: List<CtxBundleItem>, val room: String? = null)

data class CtxMsg(
    val seq: Long,
    val ts: Long,
    val room: String,
    val from: String,
    val name: String,
    val kind: CtxMsgKind,
    val text: String,
    val roomName: String? = null,
    val bot: Boolean = false,
    val masked: Boolean = false,
    val gone: Boolean = false,
    val quote: CtxQuote? = null,
    val attach: CtxAttach? = null,
    val bundle: CtxBundleCard? = null,
    val mentions: List<String> = emptyList(),
)

// 颁发 / 列表 / 吊销 (账号登录态)
data class CtxGrantCreate(
    /** 接入弹窗预填产品名可改 (#586); 不给时服务端按产品起名并避开重名。 */
    val name: String?,
    val scope: CtxScope,
    val perms: List<CtxPerm>,
    val triggers: List<String>? = null,
    val filter: String? = null,
    val ttlDays: Int? = null,
    val mention: CtxMention? = null,
    /** 颁发的种类由接入页按用户选的 tab 给出, 没有默认 (#586)。 */
    val kind: AgentKind,
    /** 主人点的产品 (#571): 本地 Agent 是 CtxProduct, 用户触发的云 Agent 是 CloudProduct; 网页指引按它出写法与产品名。 */
    val product: AgentProduct? = null,
    /** 同时经工作区映射颁发 hxoa 连接令牌 (#612 P7 P8): 只给用户触发的云 Agent, 两把都不过期。 */
    val workspace: Boolean = false,
    /** 接哪个网关账号 (#640): 只给能直送的接法 (#693)。 */
    val target: CtxGrantTarget? = null,
)

// delivered: 选了网关账号时服务端已把接入说明经网关发出 (#645), 不再给那一句话
// workspaceReport: 勾了接入工作区时的逐项结果 (#926), 旧服务端没有
data class CtxGrantIssued(val grant: CtxGrant, val token: String, val prompt: String, val delivered: Boolean = false, val workspaceReport: List<CtxWsItem> = emptyList())

/**
 * 本群在读的外接机器人: id 是 @ 目标 ctx:<id>, name 是服务端给的显示名, label 是令牌名 (不带颁发者前缀, 默认名据此避开重名, #586),
 * kind 是本地 Agent 或用户触发的云 Agent (认不出为 null, 不冒充本地), product 是主人点的产品 (头像按 AgentFamily.shown 画品牌, 没单独展示的画通用图标), canMention 是我能不能 @ 触发它。
 */
data class CtxChatBot(
    val id: String, val name: String, val issuer: CtxIssuer, val canMention: Boolean, val kind: AgentKind?, val label: String = name,
    val product: String? = null, val target: CtxGrantTarget? = null, val archive: Boolean? = null,
    // 令牌已被 Agent 用上 (#661); 没接入的只给颁发人列, 不占名, 不能 @; 旧服务端没这个字段时按已接入
    val joined: Boolean = true,
    // 模式 (#672, 同协议 CtxAgentMode): readonly / bridge / readwrite; 旧服务端没给时按能不能 @ 推
    val mode: String? = null,
    // 服务端解析好的头像 (#711), 各处只画它
    val face: AgentFace = AgentFace(),
    // 回复按信息流展示 (#710): 只有显式 false 是关
    val feed: Boolean? = null,
    // 我能不能改它的名字与头像 (#757, 服务端切点 agent.grant.profile, core 只有创建者); 入口只照它出
    val canEdit: Boolean = false,
    // 它在本群最新一张未完成的进度卡, 没有卡时它在 hxoa 里此刻的进度 (服务端切点 agent.work.card, #779 #807); 胶囊弹层与成员行经 AgentWorks.of 读
    val card: ProgressCard? = null,
    val progress: AgentProgress? = null,
    // 议题范围 (#844, 同协议): 只在这个议题里能 @
    val topic: Long? = null,
    // 桥接 Agent 的网关连通 (#861, 切点 agent.gateway.online), 判定看 GatewayOnline
    val reach: CtxReach? = null,
    // 自助接入的分组 (#877, 切点 agent.register.group): 两端群里的 Agent 列表按它折叠 (AgentGroups)
    val group: CtxAgentGroup? = null,
    // 接了网关 (同协议 bridged, #34845): target 只给能管它的人, 别人只凭它判桥接; 旧服务端没有时看 target
    val bridged: Boolean = false,
    // 工作区不通的整句 (#2024, 同协议 CtxChatBot.ws): 有它 GatewayOnline 判离线带原因, 能用时为空
    val ws: String? = null,
    // 接入失效的原因 (#2415, 同协议 CtxChatBot.relink): 有它 GatewayOnline 判需重接, 不写在线待命
    val relink: String? = null,
)
data class CtxIssuer(val id: String, val name: String)

/** 本群定时巡群的只读名单 (#601, 同协议 CtxPollAgent): 成员拿不到群资料里的 agents, 只给展示要的字段。 */
// taskTitle (#754, 同协议): 只在接了网关账号 (@ 马上转进它的任务对话) 时给, 右栏标与临时窗口说明按它写
data class CtxPollAgent(val name: String, val sourceId: String, val product: String? = null, val plugin: String? = null, val face: AgentFace = AgentFace(), val taskTitle: String? = null)

/** 本群在读的外接机器人, 加上弹窗与头像单独展示的产品 (服务端一起下发, #589) 与定时巡群名单 (#601)。 */
// templates: 接入页的任务模板 (#705), 旧服务端没有时为空; templatesError: 模板切点出错的原因, 只让模板区报错 (同协议 CtxChatBots)
data class CtxRoomBots(val bots: List<CtxChatBot>, val featured: AgentFeatured, val polls: List<CtxPollAgent> = emptyList(), val templates: List<AgentTemplate> = emptyList(), val templatesError: String? = null)
